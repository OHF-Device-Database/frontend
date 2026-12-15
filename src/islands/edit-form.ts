import { html, LitElement, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type { PropertyValues } from "lit";

import { m } from "../paraglide/messages.js";
import { getLocale } from "../paraglide/runtime.js";
import { defineElementOnce } from "../utilities/define-element.js";
import { localized } from "../utilities/localized.js";
import { icon } from "../utilities/presentation/icon.js";
import { notifyChange } from "./edit-field/events";
import type { Declaration } from "../types/declaration";
import type { EditField } from "./edit-field.js";

import "./edit-field.js";

/**
 * form of edit fields, submitting only the changed ones
 *
 * reverting lives here rather than in each field, so every field type
 * offers it the same way regardless of its own design
 */
export class EditForm extends LitElement {
	@property({ attribute: false }) declarations: Declaration[] = [];
	/** values from the server by declaration id, missing or empty means not set */
	@property({ attribute: false }) values: Readonly<Record<string, string>> = {};

	/**
	 * `default` has submit and revert all, `bar` a floating bar with submit,
	 * cancel (`edit-form-cancel`) and the number of changes
	 */
	@property() actions: "default" | "bar" = "default";
	@property({ attribute: false }) submitLabel: string | undefined;
	/** dense fields, see `EditField.compact` */
	@property({ type: Boolean }) compact = false;
	/** ids of fields whose last submit failed, marked until they're submitted again */
	@property({ attribute: false }) failed: ReadonlySet<string> = new Set();

	/** ids of the changed fields */
	@state() private _changed: ReadonlySet<string> = new Set();

	get changed(): ReadonlySet<string> {
		return this._changed;
	}

	/** the field of a declaration */
	field(id: string): EditField | undefined {
		return this._fields.find((field) => field.declaration?.id === id);
	}

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	protected override updated(changed: PropertyValues<this>): void {
		// fields pick up new values in their own update
		if (changed.has("declarations") || changed.has("values")) {
			void Promise.all(this._fields.map((field) => field.updateComplete)).then(
				this._sync,
			);
		}
	}

	private get _fields(): EditField[] {
		return [...this.querySelectorAll("edit-field")];
	}

	private _sync = (): void => {
		this._changed = new Set(
			this._fields.flatMap((field) =>
				field.changed && typeof field.declaration !== "undefined"
					? [field.declaration.id]
					: [],
			),
		);
	};

	private async _revert(id: string): Promise<void> {
		const field = this.field(id);
		if (typeof field === "undefined") {
			return;
		}
		field.revert();
		// the revert button disappears, so focus moves to the field
		await field.updateComplete;
		field.focus();
		notifyChange(field);
	}

	// `novalidate` skips the native bubbles, fields show their own errors
	private _onSubmit = (e: SubmitEvent): void => {
		e.preventDefault();
		const form = e.currentTarget as HTMLFormElement;
		if (!form.checkValidity()) {
			form.querySelector<HTMLElement>(":invalid")?.focus();
			return;
		}
		this.dispatchEvent(
			new CustomEvent<FormData>("edit-form-submit", {
				detail: new FormData(form),
				bubbles: true,
			}),
		);
	};

	private _onReset = (): void => {
		// after a real click a microtask still runs before the fields reset
		setTimeout(this._sync);
	};

	private _renderRow(declaration: Declaration) {
		const label = localized(declaration.label);

		return html`
			<div class="edit-form-row">
				<edit-field
					.declaration=${declaration}
					?compact=${this.compact}
					value=${this.values[declaration.id] ?? ""}
				></edit-field>
				${
					this._changed.has(declaration.id)
						? html`<button
								type="button"
								class="edit-form-revert"
								aria-label=${m.edit_form_revert_field({ label })}
								@click=${() => void this._revert(declaration.id)}
							>
								${icon("undo")} ${m.edit_form_revert()}
							</button>`
						: nothing
				}
				${
					// a reverted field isn't submitted again, so it's no longer pending
					this.failed.has(declaration.id) && this._changed.has(declaration.id)
						? html`<p class="edit-form-failed">
								${icon("warning")} ${m.edit_form_failed()}
							</p>`
						: nothing
				}
			</div>
		`;
	}

	private _renderFields() {
		return repeat(
			this.declarations,
			(declaration) => declaration.id,
			(declaration) => this._renderRow(declaration),
		);
	}

	private _onCancel = (): void => {
		this.dispatchEvent(new CustomEvent("edit-form-cancel", { bubbles: true }));
	};

	private _renderActions() {
		const nothingChanged = this._changed.size === 0;
		const submitLabel = this.submitLabel ?? m.edit_form_submit();

		if (this.actions === "bar") {
			return html`<div class="edit-form-bar">
				<button
					type="submit"
					class="ui-button"
					data-variant="primary"
					?disabled=${nothingChanged}
				>
					${submitLabel}
				</button>
				<button
					type="button"
					class="ui-button"
					data-variant="tonal"
					@click=${this._onCancel}
				>
					${m.device_edit_cancel()}
				</button>
				<p class="edit-form-count" role="status">
					${m.device_edit_changes({ count: this._changed.size.toLocaleString(getLocale()) })}
				</p>
			</div>`;
		}

		return html`<div class="edit-form-actions">
			<button type="submit" class="btn btn-primary" ?disabled=${nothingChanged}>
				${submitLabel}
			</button>
			<button
				type="reset"
				class="btn btn-secondary"
				?disabled=${nothingChanged}
			>
				${m.edit_form_reset()}
			</button>
		</div>`;
	}

	override render() {
		return html`
			<form
				class="edit-form"
				novalidate
				@input=${this._sync}
				@change=${this._sync}
				@submit=${this._onSubmit}
				@reset=${this._onReset}
			>
				${this._renderFields()} ${this._renderActions()}
			</form>
		`;
	}
}

defineElementOnce("edit-form", EditForm);

declare global {
	interface HTMLElementTagNameMap {
		"edit-form": EditForm;
	}
	interface HTMLElementEventMap {
		"edit-form-submit": CustomEvent<FormData>;
		"edit-form-cancel": CustomEvent<undefined>;
	}
}
