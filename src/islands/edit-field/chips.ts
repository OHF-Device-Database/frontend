import { html, LitElement, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import { createRef, ref } from "lit/directives/ref.js";
import { repeat } from "lit/directives/repeat.js";
import type { PropertyValues } from "lit";

import { m } from "../../paraglide/messages.js";
import { defineElementOnce } from "../../utilities/define-element.js";
import {
	addToList,
	moveItem,
	parseList,
	removeFromList,
	serializeList,
} from "../../utilities/list-value.js";
import { icon } from "../../utilities/presentation/icon.js";
import { notifyChange } from "./events";
import type { ComboboxSource } from "./combobox";

import "./combobox.js";

/** how long a finger holds a chip to pick it up */
const TOUCH_HOLD_MS = 300;

/**
 * a list of resources in order, as Figma's multi "Select field" (31567:734)
 * with its "Select / Chip" chips (31567:554): each picked item a removable
 * chip, and the searchable combobox after them to add more, the picked ones
 * left out. the order is the list's, the first is the main one; chips are
 * dragged into place with a mouse, pen or finger. a list can't be emptied.
 *
 * keys: each chip is one tab stop, described with how to use it; Alt or
 * Ctrl with an arrow moves it, Backspace or Delete removes it, Backspace in
 * the empty search moves to the last chip. what changed is announced in a
 * polite live region
 */
export class EditFieldChips extends LitElement {
	@property({ attribute: false }) source: ComboboxSource | undefined;
	/** comma-joined ids in order, see utilities/list-value */
	@property({ attribute: false }) value = "";
	@property({ attribute: false }) controlId = "";
	@property({ attribute: false }) labelId = "";
	@property({ attribute: false }) describedBy: string | undefined;
	@property({ attribute: false }) invalid = false;
	@property({ attribute: false }) disabled = false;

	/** the box, once rendered: the search's list opens under all of it */
	@state() private _box: HTMLElement | undefined;
	@state() private _labels: ReadonlyMap<string, string> = new Map();

	private readonly _boxRef = createRef<HTMLDivElement>();
	private readonly _status = createRef<HTMLParagraphElement>();
	/** the chip being dragged, from the pointer that holds it */
	private _drag:
		| {
				id: string;
				pointerId: number;
				chip: HTMLElement;
				x: number;
				y: number;
				moved: boolean;
				/** where it would land, an index among the other chips */
				to: number;
				/**
				 * a finger drags only once it held still or moved sideways,
				 * a mouse or pen right away
				 */
				armed: boolean;
				hold: ReturnType<typeof setTimeout> | undefined;
		  }
		| undefined;
	/** the picked ids as a set for the search, kept while the value is the same */
	private _exclude: { value: string; ids: ReadonlySet<string> } = {
		value: "",
		ids: new Set(),
	};

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	protected override firstUpdated(): void {
		this._box = this._boxRef.value;
	}

	protected override willUpdate(changed: PropertyValues<this>): void {
		// disabled mid-drag: the chip goes back, nothing moves
		if (changed.has("disabled") && this.disabled) {
			this._endDrag();
		}
		if (changed.has("value") || changed.has("source")) {
			this._resolveLabels();
		}
	}

	private get _items(): string[] {
		return parseList(this.value);
	}

	private _label(id: string): string {
		return this._labels.get(id) ?? id;
	}

	private _resolveLabels(): void {
		const { source } = this;
		if (typeof source === "undefined") {
			return;
		}
		for (const id of this._items) {
			if (this._labels.has(id)) {
				continue;
			}
			source.label(id).then(
				(label) => {
					this._labels = new Map(this._labels).set(id, label);
				},
				// keeps showing the id
				() => undefined,
			);
		}
	}

	private _announce(message: string): void {
		const status = this._status.value;
		if (typeof status === "undefined") {
			return;
		}
		// emptied first, so the same words twice are read twice
		status.textContent = "";
		requestAnimationFrame(() => {
			status.textContent = message;
		});
	}

	/** hands the new list to the field, then moves focus once it's drawn */
	private _change(
		items: readonly string[],
		message: string,
		focus: () => HTMLElement | null | undefined,
	): void {
		this.dispatchEvent(
			new CustomEvent<string>("chips-change", { detail: serializeList(items) }),
		);
		notifyChange(this);
		if (message !== "") {
			this._announce(message);
		}
		// the field passes the value back down in its next update
		requestAnimationFrame(() => focus()?.focus());
	}

	private _chip(id: string): HTMLElement | null {
		return this.querySelector<HTMLElement>(
			`.edit-field-chip[data-id="${CSS.escape(id)}"]`,
		);
	}

	private get _input(): HTMLElement | null {
		return this.querySelector(`#${CSS.escape(this.controlId)}`);
	}

	private _add = (e: CustomEvent<string>): void => {
		const id = e.detail;
		this._change(addToList(this._items, id), "", () => this._input);
		// said by name, which the search knew when it was picked
		void this._nameOf(id).then((label) =>
			this._announce(m.edit_field_categories_added({ label })),
		);
	};

	private async _nameOf(id: string): Promise<string> {
		const known = this._labels.get(id);
		if (typeof known !== "undefined" || typeof this.source === "undefined") {
			return known ?? id;
		}
		const label = await this.source.label(id).catch(() => id);
		this._labels = new Map(this._labels).set(id, label);
		return label;
	}

	private _remove(id: string): void {
		if (this.disabled) {
			return;
		}
		const items = this._items;
		const label = this._label(id);
		if (items.length <= 1) {
			this._announce(m.edit_field_categories_keep_one());
			return;
		}
		const index = items.indexOf(id);
		const next = removeFromList(items, id);
		// the chip that takes its place, the one before it, or the search
		const neighbour = next[index] ?? next[index - 1];
		this._change(next, m.edit_field_categories_removed({ label }), () =>
			typeof neighbour !== "undefined" ? this._chip(neighbour) : this._input,
		);
	}

	private _move(id: string, to: number): void {
		if (this.disabled) {
			return;
		}
		const items = this._items;
		const next = moveItem(items, id, to);
		if (serializeList(next) === serializeList(items)) {
			return;
		}
		this._change(
			next,
			m.edit_field_categories_moved({
				label: this._label(id),
				position: String(next.indexOf(id) + 1),
				count: String(next.length),
			}),
			// the chip keeps the focus wherever it went
			() => this._chip(id),
		);
	}

	private _onChipKeyDown(e: KeyboardEvent, id: string): void {
		if (this.disabled || e.target !== e.currentTarget) {
			return;
		}
		if (e.key === "Backspace" || e.key === "Delete") {
			e.preventDefault();
			this._remove(id);
			return;
		}
		const step =
			e.key === "ArrowLeft" || e.key === "ArrowUp"
				? -1
				: e.key === "ArrowRight" || e.key === "ArrowDown"
					? 1
					: 0;
		if (step !== 0 && (e.altKey || e.ctrlKey)) {
			e.preventDefault();
			this._move(id, this._items.indexOf(id) + step);
		}
	}

	private _onSearchKeyDown = (e: KeyboardEvent): void => {
		const input = e.target;
		const last = this._items.at(-1);
		if (
			e.key === "Backspace" &&
			input instanceof HTMLInputElement &&
			input.value === "" &&
			typeof last !== "undefined"
		) {
			e.preventDefault();
			this._chip(last)?.focus();
		}
	};

	/*
	 * dragging: the chip follows the pointer once it moved a few pixels (a
	 * tap only focuses it), a line marks where it would land, and letting go
	 * moves it there. pointer capture keeps the events coming outside the box
	 */
	private _onPointerDown(e: PointerEvent, id: string): void {
		// one chip at a time: a second finger doesn't take over
		if (
			this.disabled ||
			typeof this._drag !== "undefined" ||
			e.button !== 0 ||
			(e.target as Element).closest("button") !== null
		) {
			return;
		}
		const chip = e.currentTarget as HTMLElement;
		chip.setPointerCapture(e.pointerId);
		const touch = e.pointerType === "touch";
		const drag: NonNullable<EditFieldChips["_drag"]> = {
			id,
			pointerId: e.pointerId,
			chip,
			x: e.clientX,
			y: e.clientY,
			moved: false,
			to: this._items.indexOf(id),
			armed: !touch,
			hold: undefined,
		};
		if (touch) {
			// a long press picks the chip up, a swipe scrolls the page
			drag.hold = setTimeout(() => {
				drag.armed = true;
				chip.classList.add("is-armed");
			}, TOUCH_HOLD_MS);
		}
		this._drag = drag;
	}

	/** an armed finger moves the chip, not the page (`touch-action: pan-y`) */
	private _onTouchMove = (e: TouchEvent): void => {
		if (this._drag?.armed === true && e.cancelable) {
			e.preventDefault();
		}
	};

	override connectedCallback(): void {
		super.connectedCallback();
		this.addEventListener("touchmove", this._onTouchMove, { passive: false });
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.removeEventListener("touchmove", this._onTouchMove);
		this._endDrag();
	}

	private _onPointerMove = (e: PointerEvent): void => {
		const drag = this._drag;
		if (typeof drag === "undefined" || e.pointerId !== drag.pointerId) {
			return;
		}
		const dx = e.clientX - drag.x;
		const dy = e.clientY - drag.y;
		if (!drag.armed) {
			// a finger before the long press: clearly sideways drags, anything
			// else is left to the page's scrolling
			if (Math.abs(dx) > 8 && Math.abs(dx) > 2 * Math.abs(dy)) {
				drag.armed = true;
			} else {
				if (Math.abs(dy) > 8) {
					this._endDrag();
				}
				return;
			}
		}
		if (!drag.moved && Math.hypot(dx, dy) < 4) {
			return;
		}
		drag.moved = true;
		drag.chip.classList.add("is-dragging");
		drag.chip.style.translate = `${dx}px ${dy}px`;
		this._mark(drag, e.clientX, e.clientY);
	};

	/** the landing place: before the chip under the pointer, or after it on its right half */
	private _mark(
		drag: NonNullable<EditFieldChips["_drag"]>,
		x: number,
		y: number,
	): void {
		const others = [
			...this.querySelectorAll<HTMLElement>(".edit-field-chip"),
		].filter((chip) => chip !== drag.chip);
		for (const chip of others) {
			chip.removeAttribute("data-drop");
		}
		if (others.length === 0) {
			return;
		}
		// the nearest chip, rows first
		const scored = others.map((chip, index) => {
			const rect = chip.getBoundingClientRect();
			const row =
				y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
			const column =
				x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
			return { chip, index, rect, score: row * 1000 + column };
		});
		const nearest = scored.reduce((best, item) =>
			item.score < best.score ? item : best,
		);
		const after = x > nearest.rect.left + nearest.rect.width / 2;
		nearest.chip.dataset["drop"] = after ? "after" : "before";
		drag.to = nearest.index + (after ? 1 : 0);
	}

	private _onPointerUp = (e: PointerEvent): void => {
		const drag = this._drag;
		if (typeof drag === "undefined" || e.pointerId !== drag.pointerId) {
			return;
		}
		this._endDrag();
		if (drag.moved && !this.disabled) {
			this._move(drag.id, drag.to);
		}
	};

	/** a cancelled or lost pointer ends its own drag, not another one */
	private _onPointerLost = (e: PointerEvent): void => {
		if (this._drag?.pointerId === e.pointerId) {
			this._endDrag();
		}
	};

	private _endDrag = (): void => {
		const drag = this._drag;
		this._drag = undefined;
		if (typeof drag === "undefined") {
			return;
		}
		clearTimeout(drag.hold);
		drag.chip.classList.remove("is-dragging", "is-armed");
		drag.chip.style.translate = "";
		if (drag.chip.hasPointerCapture(drag.pointerId)) {
			drag.chip.releasePointerCapture(drag.pointerId);
		}
		for (const chip of this.querySelectorAll<HTMLElement>(".edit-field-chip")) {
			chip.removeAttribute("data-drop");
		}
	};

	private get _excluded(): ReadonlySet<string> {
		if (this._exclude.value !== this.value) {
			this._exclude = { value: this.value, ids: new Set(this._items) };
		}
		return this._exclude.ids;
	}

	override render() {
		const items = this._items;
		const only = items.length <= 1;
		const hintId = `${this.controlId}-chip-hint`;

		return html`
			<div class="edit-field-control edit-field-chips" ${ref(this._boxRef)}>
				<ul class="edit-field-chip-list" aria-labelledby=${this.labelId}>
					${repeat(
						items,
						(id) => id,
						(id) => {
							const label = this._label(id);
							return html`<li
								class="edit-field-chip"
								data-id=${id}
								tabindex=${this.disabled ? "-1" : "0"}
								aria-label=${label}
								aria-describedby=${hintId}
								@keydown=${(e: KeyboardEvent) => this._onChipKeyDown(e, id)}
								@pointerdown=${(e: PointerEvent) => this._onPointerDown(e, id)}
								@pointermove=${this._onPointerMove}
								@pointerup=${this._onPointerUp}
								@pointercancel=${this._onPointerLost}
								@lostpointercapture=${this._onPointerLost}
							>
								<span class="edit-field-chip-label">${label}</span>
								<button
									type="button"
									class="edit-field-chip-action"
									data-action="remove"
									tabindex="-1"
									aria-label=${m.edit_field_categories_remove({ label })}
									title=${only ? m.edit_field_categories_keep_one() : nothing}
									aria-disabled=${only ? "true" : nothing}
									?disabled=${this.disabled}
									@click=${() => this._remove(id)}
								>
									${icon("x", 14)}
								</button>
							</li>`;
						},
					)}
				</ul>
				<edit-field-combobox
					class="edit-field-chips-search"
					.source=${this.source}
					.value=${""}
					.controlId=${this.controlId}
					.labelId=${this.labelId}
					.describedBy=${this.describedBy}
					.invalid=${this.invalid}
					.disabled=${this.disabled}
					.placeholder=${m.edit_field_categories_add()}
					.clearOnPick=${true}
					.exclude=${this._excluded}
					.popoverAnchor=${this._box}
					@combobox-pick=${this._add}
					@keydown=${this._onSearchKeyDown}
				></edit-field-combobox>
			</div>
			<p class="edit-field-chips-status" id=${hintId} hidden>
				${m.edit_field_categories_chip_hint()}
			</p>
			<p class="edit-field-chips-status" role="status" ${ref(this._status)}></p>
		`;
	}
}

defineElementOnce("edit-field-chips", EditFieldChips);

declare global {
	interface HTMLElementTagNameMap {
		"edit-field-chips": EditFieldChips;
	}
}
