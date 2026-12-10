import { html, LitElement, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { createRef, ref } from "lit/directives/ref.js";
import type { PropertyValues } from "lit";

import { m } from "../../paraglide/messages.js";
import { defineElementOnce } from "../../utilities/define-element.js";
import * as presentation from "../../utilities/presentation";
import { icon } from "../../utilities/presentation/icon.js";
import { notifyChange } from "./events";

export type ListboxOption = {
	id: string;
	title: string;
	subtitle?: string | undefined;
	icon?: ReturnType<typeof presentation.declarationIcon> | undefined;
};

/**
 * a select of a few options, drawn like Figma's open "Select field": a
 * button that opens a list, the picked option marked with a check. follows
 * the WAI-ARIA select-only combobox, with the keys of the edit fields'
 * searchable combobox: arrows move, Enter or Space picks, Escape closes,
 * Tab closes and moves on, Home and End jump, typing a letter jumps to an
 * option starting with it
 * https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/
 */
export class EditFieldListbox extends LitElement {
	@property({ attribute: false }) options: readonly ListboxOption[] = [];
	@property({ attribute: false }) value = "";
	@property({ attribute: false }) controlId = "";
	@property({ attribute: false }) labelId = "";
	@property({ attribute: false }) describedBy: string | undefined;
	@property({ attribute: false }) invalid = false;
	@property({ attribute: false }) disabled = false;

	@state() private _open = false;
	@state() private _active = -1;

	private readonly _anchor = createRef<HTMLDivElement>();
	private readonly _popover = createRef<HTMLDivElement>();

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	// untyped, the map also holds private state keys
	protected override updated(changed: PropertyValues): void {
		const popover = this._popover.value;
		if (typeof popover !== "undefined" && changed.has("_open")) {
			if (this._open && !popover.matches(":popover-open")) {
				const source = this._anchor.value;
				popover.showPopover(
					typeof source !== "undefined" ? { source } : undefined,
				);
			} else if (!this._open && popover.matches(":popover-open")) {
				popover.hidePopover();
			}
		}
		if (changed.has("_active") && this._active !== -1) {
			this.querySelector(`#${this._optionId(this._active)}`)?.scrollIntoView({
				block: "nearest",
				// the list follows the keys, whatever the page's scroll behaviour
				behavior: "instant",
			});
		}
	}

	private get _listboxId(): string {
		return `${this.controlId}-listbox`;
	}

	private _optionId(index: number): string {
		return `${this.controlId}-option-${index}`;
	}

	private get _picked(): number {
		return this.options.findIndex(({ id }) => id === this.value);
	}

	// nothing highlighted while unset, so Tab doesn't pick for the user
	private _show(active = this._picked): void {
		this._open = true;
		this._active = active;
	}

	private _close(): void {
		this._open = false;
		this._active = -1;
	}

	private _pick(index: number): void {
		const option = this.options[index];
		this._close();
		if (typeof option === "undefined" || option.id === this.value) {
			return;
		}
		this.dispatchEvent(
			new CustomEvent<string>("listbox-pick", { detail: option.id }),
		);
		notifyChange(this);
	}

	private _onClick = (): void => {
		if (this._open) {
			this._close();
		} else {
			this._show();
		}
	};

	private _onKeyDown = (e: KeyboardEvent): void => {
		const last = this.options.length - 1;
		if (last < 0) {
			return;
		}
		switch (e.key) {
			case "ArrowDown":
				e.preventDefault();
				if (!this._open) {
					this._show();
				} else {
					this._active = Math.min(this._active + 1, last);
				}
				return;
			case "ArrowUp":
				e.preventDefault();
				if (!this._open) {
					this._show();
				} else {
					this._active = Math.max(this._active - 1, 0);
				}
				return;
			case "Home":
				e.preventDefault();
				this._show(0);
				return;
			case "End":
				e.preventDefault();
				this._show(last);
				return;
			case "Enter":
			case " ":
				e.preventDefault();
				if (this._open) {
					this._pick(this._active);
				} else {
					this._show();
				}
				return;
			case "Escape":
				if (this._open) {
					e.preventDefault();
					this._close();
				}
				return;
			case "Tab":
				// keeps the highlighted option and moves on, as a native select
				if (this._open) {
					this._pick(this._active);
				}
				return;
			default:
				// a letter jumps to the next option starting with it
				if (e.key.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey) {
					const key = e.key.toLocaleLowerCase();
					const from = this._open ? this._active : this._picked;
					const order = [...this.options.keys()].map(
						(offset) => (from + 1 + offset) % this.options.length,
					);
					const next = order.find((index) =>
						this.options[index]?.title.toLocaleLowerCase().startsWith(key),
					);
					if (typeof next !== "undefined") {
						this._show(next);
					}
				}
		}
	};

	private _onFocusOut = (e: FocusEvent): void => {
		if (!this.contains(e.relatedTarget as Node | null)) {
			this._close();
		}
	};

	override render() {
		const picked = this.options[this._picked];
		const active = this._open && this._active !== -1;
		const subtitleId = `${this.controlId}-subtitle`;

		return html`
			<div
				class="edit-field-control edit-field-select"
				${ref(this._anchor)}
				@focusout=${this._onFocusOut}
			>
				<span
					class="edit-field-select-icon"
					data-option=${picked?.id ?? nothing}
					aria-hidden="true"
				>
					${icon(picked?.icon ?? presentation.declarationIcon(""), 16)}
				</span>
				<button
					type="button"
					id=${this.controlId}
					class="edit-field-select-button"
					role="combobox"
					aria-haspopup="listbox"
					aria-expanded=${this._open ? "true" : "false"}
					aria-controls=${this._listboxId}
					aria-activedescendant=${active ? this._optionId(this._active) : nothing}
					aria-describedby=${
						[
							this.describedBy,
							typeof picked?.subtitle !== "undefined" ? subtitleId : undefined,
						]
							.filter((id) => typeof id !== "undefined")
							.join(" ") || nothing
					}
					aria-invalid=${this.invalid ? "true" : nothing}
					?disabled=${this.disabled}
					@click=${this._onClick}
					@keydown=${this._onKeyDown}
					@keyup=${(e: KeyboardEvent) => {
						if (e.key === " ") {
							e.preventDefault();
						}
					}}
				>
					${picked?.title ?? m.edit_field_not_set_yet()}
				</button>
				<span class="edit-field-select-chevron" aria-hidden="true">
					${icon("chevronDown")}
				</span>
			</div>
			${
				typeof picked?.subtitle !== "undefined"
					? html`<p class="edit-field-select-subtitle" id=${subtitleId}>
							${picked.subtitle}
						</p>`
					: nothing
			}
			<div
				class="edit-field-popover edit-field-listbox"
				popover="manual"
				${ref(this._popover)}
				@mousedown=${(e: MouseEvent) => e.preventDefault()}
			>
				<ul
					role="listbox"
					id=${this._listboxId}
					aria-labelledby=${ifDefined(this.labelId || undefined)}
				>
					${this.options.map(
						(option, index) => html`
							<li
								role="option"
								id=${this._optionId(index)}
								aria-selected=${index === this._picked ? "true" : "false"}
								class=${index === this._active ? "is-active" : ""}
								@click=${() => this._pick(index)}
								@mousemove=${() => {
									this._active = index;
								}}
							>
								<span
									class="edit-field-select-icon"
									data-option=${option.id}
									aria-hidden="true"
								>
									${icon(option.icon ?? presentation.declarationIcon(""), 16)}
								</span>
								<span class="edit-field-listbox-title">${option.title}</span>
								${
									index === this._picked
										? html`<span
												class="edit-field-listbox-check"
												aria-hidden="true"
											>
												${icon("check", 16)}
											</span>`
										: nothing
								}
							</li>
						`,
					)}
				</ul>
			</div>
		`;
	}
}

defineElementOnce("edit-field-listbox", EditFieldListbox);

declare global {
	interface HTMLElementTagNameMap {
		"edit-field-listbox": EditFieldListbox;
	}
}
