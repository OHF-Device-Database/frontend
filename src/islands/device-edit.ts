import { html, LitElement, nothing, render } from "lit";
import { property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type { TransitionBeforePreparationEvent } from "astro:transitions/client";
import type { PropertyValues } from "lit";

import { getDeclarations, rememberResourceName } from "../io/declaration";
import { IoProposalsResponse } from "../io/proposal";
import { GitHubOperation } from "../io/vendor/github/operations";
import { GitHubSession } from "../io/vendor/github/session";
import { m } from "../paraglide/messages.js";
import { defineElementOnce } from "../utilities/define-element.js";
import { displayValue } from "../utilities/display-value.js";
import { localized } from "../utilities/localized.js";
import { icon } from "../utilities/presentation/icon.js";
import { renderSubmittedToast } from "./submitted-toast";
import type { IoDeviceEditField, IoProposal } from "../io/proposal";
import type { Declaration } from "../types/declaration";
import type { DeviceEditEntry } from "./device-edit-entry";
import type { EditForm } from "./edit-form.js";

// loaded with this module, only once the user enters edit mode
import "../styles/device-edit.css";
import "./edit-form.js";

/** a changed field as the summary shows it */
type SummaryRow = {
	declaration: Declaration;
	current: string;
	proposed: string;
};

type SubmitError =
	"session" | "unavailable" | "permission" | "generic" | undefined;

const SUBMIT_TIMEOUT_MS = 60_000;
let instances = 0;

const text = (value: FormDataEntryValue | null): string =>
	typeof value === "string" ? value : "";

/**
 * edit mode of a device page, in place of the page's header. the fields and
 * their order come from the server, joined with the declarations by id
 */
export class DeviceEdit extends LitElement {
	@property({ attribute: false }) deviceId = "";
	@property({ attribute: false }) deviceName = "";
	@property({ attribute: false }) fields: IoDeviceEditField[] = [];
	@property({ attribute: false }) declarations: Declaration[] = [];

	@state() private _summary: SummaryRow[] = [];
	@state() private _submitting = false;
	@state() private _submitError: SubmitError;
	/**
	 * after a partly failed submit: the pull requests that were opened, their
	 * fields leave the form, and the fields to submit again
	 */
	@state() private _opened: IoProposal[] = [];
	@state() private _failed: ReadonlySet<string> = new Set();

	/** called with the proposals opened in this edit, once it's left */
	onExit: ((proposals?: IoProposal[]) => void) | undefined;
	/** called after a partly failed submit, the editor stays open */
	onPartial:
		((opened: IoProposal[], failed: readonly string[]) => void) | undefined;

	private readonly _id = `device-edit-${instances++}`;
	private readonly _submissionId = crypto.randomUUID();
	private _formData: FormData | undefined;
	/** set once changes were submitted or discarded, the guards let go */
	private _leaving = false;
	/** the page's place in the session history (astro's router keeps an index) */
	private _historyIndex: unknown;
	/** the router's navigation of stepping back to the page */
	private _returning = false;

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	protected override willUpdate(changed: PropertyValues<this>): void {
		if (!changed.has("fields") && !changed.has("declarations")) {
			return;
		}
		// the names the page came with, or a picker shows the id while it asks
		for (const { id, names } of this.fields) {
			const declaration = this.declarations.find(
				(candidate) => candidate.id === id,
			);
			if (declaration?.type !== "picker" || declaration.resource === "none") {
				continue;
			}
			for (const [value, name] of Object.entries(names ?? {})) {
				rememberResourceName(declaration.resource, value, name);
			}
		}
	}

	/** Figma's "Edit mode" tab, hanging from the top of the header */
	private _pill: HTMLElement | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		document.documentElement.toggleAttribute("data-device-editing", true);
		const header = document.querySelector("[data-appnav]");
		if (header !== null) {
			const pill = document.createElement("p");
			pill.className = "device-edit-pill";
			// the page's heading says it, this only shows it
			pill.setAttribute("aria-hidden", "true");
			pill.textContent = m.device_edit_mode();
			header.append(pill);
			this._pill = pill;
		}
		this._historyIndex = (history.state as { index?: unknown } | null)?.index;
		window.addEventListener("beforeunload", this._onBeforeUnload);
		document.addEventListener(
			"astro:before-preparation",
			this._onBeforePreparation,
		);
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		document.documentElement.toggleAttribute("data-device-editing", false);
		this._pill?.remove();
		this._pill = undefined;
		window.removeEventListener("beforeunload", this._onBeforeUnload);
		document.removeEventListener(
			"astro:before-preparation",
			this._onBeforePreparation,
		);
	}

	private get _form(): EditForm | null {
		return this.querySelector("edit-form");
	}

	private get _dirty(): boolean {
		return !this._leaving && (this._form?.changed.size ?? 0) > 0;
	}

	private _dialog(name: "summary" | "discard"): HTMLDialogElement | null {
		return this.querySelector(`#${this._id}-${name}`);
	}

	/**
	 * brings the fields into view, e.g. when opened scrolled down or on a
	 * phone, then moves focus to the heading,
	 * which says where the user is. the scroll leaves room for the header
	 * and the docked actions (scroll padding in device-page.css)
	 */
	reveal(): void {
		const reduce = window.matchMedia(
			"(prefers-reduced-motion: reduce)",
		).matches;
		this.scrollIntoView({
			block: "nearest",
			behavior: reduce ? "auto" : "smooth",
		});
		this.querySelector<HTMLElement>(`#${this._id}-title`)?.focus({
			preventScroll: true,
		});
	}

	private _onBeforeUnload = (e: BeforeUnloadEvent): void => {
		if (this._dirty) {
			e.preventDefault();
		}
	};

	/** asks before dropping the changes, `true` when the user discards them */
	private _confirmDiscard(): Promise<boolean> {
		const dialog = this._dialog("discard");
		if (dialog === null) {
			return Promise.resolve(true);
		}
		dialog.returnValue = "";
		dialog.showModal();
		return new Promise((resolve) => {
			dialog.addEventListener(
				"close",
				() => {
					const discard = dialog.returnValue === "discard";
					this._leaving = discard;
					resolve(discard);
				},
				{ once: true },
			);
		});
	}

	// `preventDefault` would turn a soft navigation into a full page load, so
	// the loader waits for the answer instead. a loader that never settles
	// keeps the page, the next navigation drops it
	private _onBeforePreparation = (e: Event): void => {
		const event = e as TransitionBeforePreparationEvent;
		if (!this._dirty) {
			return;
		}
		const load = event.loader;
		const keep = () => new Promise<void>(() => {});
		if (event.navigationType !== "traverse") {
			event.loader = async () => {
				await ((await this._confirmDiscard()) ? load() : keep());
			};
			return;
		}
		// back and forward already moved in history: step back to the page
		// first, then ask
		if (this._returning) {
			this._returning = false;
			event.loader = keep;
			return;
		}
		const index = (history.state as { index?: unknown } | null)?.index;
		if (typeof index !== "number" || typeof this._historyIndex !== "number") {
			return;
		}
		const delta = index - this._historyIndex;
		this._returning = true;
		history.go(-delta);
		// a step onto a section of the page isn't prepared, nothing to drop
		window.addEventListener(
			"popstate",
			() => {
				this._returning = false;
			},
			{ once: true },
		);
		event.loader = async () => {
			if (await this._confirmDiscard()) {
				history.go(delta);
			}
			await keep();
		};
	};

	private _values(): Record<string, string> {
		return Object.fromEntries(this.fields.map(({ id, value }) => [id, value]));
	}

	private async _currentDisplay(declaration: Declaration): Promise<string> {
		const field = this.fields.find(({ id }) => id === declaration.id);
		if (typeof field === "undefined" || field.value === "") {
			return m.edit_field_unset();
		}
		return field.label ?? displayValue(declaration, field.value);
	}

	// The keyed rows keep their source inputs until the field is reverted.
	private _onInput = (event: Event): void => {
		const { changed } = event.currentTarget as EditForm;
		const remaining = this._summary.filter(({ declaration }) =>
			changed.has(declaration.id),
		);
		if (remaining.length !== this._summary.length) {
			this._summary = remaining;
		}
	};

	// valid changes, shown for a last look before they're submitted
	private _onSubmit = async (e: CustomEvent<FormData>): Promise<void> => {
		// only changed fields are in it, as they're submitted
		const data = e.detail;
		this._formData = data;
		const changed = this.declarations.filter(({ id }) => data.has(id));
		this._summary = await Promise.all(
			changed.map(async (declaration) => ({
				declaration,
				current: await this._currentDisplay(declaration),
				proposed: await displayValue(
					declaration,
					text(data.get(declaration.id)),
				),
			})),
		);
		this._submitError = undefined;
		await this.updateComplete;
		const dialog = this._dialog("summary");
		dialog?.showModal();
		dialog?.querySelector(".ui-modal-body")?.scrollTo(0, 0);
	};

	private _onCancel = async (): Promise<void> => {
		if (!this._dirty || (await this._confirmDiscard())) {
			this.onExit?.(this._opened);
		}
	};

	private _submitSummary = async (e: SubmitEvent): Promise<void> => {
		e.preventDefault();
		if (this._submitting || typeof this._formData === "undefined") {
			return;
		}
		const body = new FormData();
		for (const [key, value] of this._formData) {
			body.append(key, value);
		}
		for (const [key, value] of new FormData(
			e.currentTarget as HTMLFormElement,
		)) {
			if (typeof value === "string" && value.trim() !== "") {
				body.append(key, value.trim());
			}
		}

		this._submitting = true;
		this._submitError = undefined;
		try {
			const post = () =>
				fetch(`/api/devices/${encodeURIComponent(this.deviceId)}/proposals`, {
					method: "POST",
					headers: { "Idempotency-Key": this._submissionId },
					signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
					body,
					credentials: "same-origin",
				});
			let response = await post();
			// access tokens are short-lived: renew once before asking to sign in
			// again, which would lose the changes
			if (
				response.status === 401 &&
				(await GitHubOperation.renew(GitHubSession.token.read()?.token))
					.status === "renewed"
			) {
				response = await post();
			}
			if (response.status === 401) {
				this._submitError = "session";
				return;
			}
			// the edit button isn't offered then, unless the setup changed meanwhile
			if (response.status === 503) {
				this._submitError = "unavailable";
				return;
			}
			if (response.status === 403) {
				this._submitError = "permission";
				return;
			}
			const result =
				response.ok || response.status === 502
					? IoProposalsResponse.safeParse(
							await response.json().catch(() => undefined),
						)
					: undefined;
			if (result?.success !== true) {
				this._submitError = "generic";
				return;
			}
			const { proposals, failed } = result.data;
			// a retry submits only the fields that failed
			const opened = [
				...this._opened.filter(
					({ field }) =>
						!proposals.some((proposal) => proposal.field === field),
				),
				...proposals,
			];
			if (!response.ok) {
				if (failed.length === 0) {
					this._submitError = "generic";
					return;
				}
				this._opened = opened;
				this._failed = new Set(failed);
				this._dialog("summary")?.close();
				// the failed fields stay in the form, marked; the toast says
				// what was and wasn't submitted
				this.onPartial?.(opened, failed);
				return;
			}
			this._dialog("summary")?.close();
			this._formData = undefined;
			this._leaving = true;
			this.onExit?.(opened);
		} catch (error) {
			console.error(error);
			this._submitError = "generic";
		} finally {
			this._submitting = false;
		}
	};

	private _closeSummary = (): void => {
		if (!this._submitting) {
			this._dialog("summary")?.close();
		}
	};

	private _renderSummary() {
		const titleId = `${this._id}-summary-title`;
		const errorId = `${this._id}-summary-error`;

		return html`<dialog
			id="${this._id}-summary"
			class="ui-modal device-edit-summary"
			aria-labelledby=${titleId}
			@cancel=${(e: Event) => {
				// the response decides what stays in the form, so no edits meanwhile
				if (this._submitting) {
					e.preventDefault();
				}
			}}
		>
			<form novalidate @submit=${this._submitSummary}>
				<header class="ui-modal-header">
					<h2 class="ui-modal-title" id=${titleId}>
						${m.device_edit_summary_title()}
					</h2>
					<button
						type="button"
						class="ui-button"
						data-variant="plain"
						data-icon-only
						aria-label=${m.device_edit_summary_close()}
						aria-disabled=${this._submitting ? "true" : nothing}
						@click=${this._closeSummary}
					>
						${icon("x", 20)}
					</button>
				</header>
				<div class="ui-modal-body">
					<p class="device-edit-summary-intro">
						${m.device_edit_summary_intro()}
					</p>
					<ul class="device-edit-summary-list">
						${repeat(
							this._summary,
							({ declaration }) => declaration.id,
							({ declaration, current, proposed }) => {
								const label = localized(declaration.label);
								const rowId = `${this._id}-summary-${declaration.id}`;
								return html`<li
									class="device-edit-summary-row"
									aria-labelledby="${rowId}-label"
								>
									<h3 class="device-edit-summary-label" id="${rowId}-label">
										${label}
									</h3>
									<dl class="device-edit-summary-values">
										<div>
											<dt>${m.device_edit_summary_current()}</dt>
											<dd>${current}</dd>
										</div>
										<div>
											<dt>${m.device_edit_summary_proposed()}</dt>
											<dd>${proposed}</dd>
										</div>
									</dl>
									<div class="ui-field">
										<label class="ui-field-label" for="${rowId}-source">
											${m.device_edit_summary_source()}
										</label>
										<p class="ui-field-hint" id="${rowId}-source-hint">
											${m.device_edit_summary_source_hint()}
										</p>
										<div class="ui-field-control">
											<input
												class="ui-field-input"
												id="${rowId}-source"
												name="source.${declaration.id}"
												maxlength="500"
												autocomplete="off"
												aria-describedby="${rowId}-source-hint"
											/>
										</div>
									</div>
								</li>`;
							},
						)}
					</ul>
					<div class="device-edit-summary-error" id=${errorId} role="alert">
						${
							this._submitError === "session"
								? html`<p>
										${icon("warning")} ${m.device_edit_error_session()}
									</p>`
								: this._submitError === "permission"
									? html`<p>
											${icon("warning")} ${m.device_edit_error_permission()}
										</p>`
									: this._submitError === "unavailable"
										? html`<p>
												${icon("warning")} ${m.device_edit_error_unavailable()}
											</p>`
										: this._submitError === "generic"
											? html`<p>
													${icon("warning")} ${m.device_edit_error_generic()}
												</p>`
											: nothing
						}
					</div>
				</div>
				<footer class="ui-modal-footer">
					<button
						type="button"
						class="ui-button"
						data-variant="tonal"
						aria-disabled=${this._submitting ? "true" : nothing}
						@click=${this._closeSummary}
					>
						${m.device_edit_summary_back()}
					</button>
					<button
						type="submit"
						class="ui-button device-edit-submit"
						data-variant="primary"
						aria-disabled=${this._submitting ? "true" : nothing}
						aria-describedby=${this._submitError ? errorId : nothing}
					>
						<!-- both labels take the same cell, so the width never changes -->
						<span ?hidden=${this._submitting}>
							${m.device_edit_summary_submit()}
						</span>
						<span ?hidden=${!this._submitting}>
							<span class="device-edit-spinner"></span>
							${m.device_edit_summary_submitting()}
						</span>
					</button>
				</footer>
				<p class="device-edit-summary-status" role="status">
					${this._submitting ? m.device_edit_summary_submitting() : nothing}
				</p>
			</form>
		</dialog>`;
	}

	private _renderDiscard() {
		const titleId = `${this._id}-discard-title`;
		const bodyId = `${this._id}-discard-body`;

		return html`<dialog
			id="${this._id}-discard"
			class="ui-modal"
			data-size="sm"
			role="alertdialog"
			aria-labelledby=${titleId}
			aria-describedby=${bodyId}
		>
			<header class="ui-modal-header">
				<h2 class="ui-modal-title" id=${titleId}>
					${m.device_edit_discard_title()}
				</h2>
			</header>
			<div class="ui-modal-body">
				<p id=${bodyId}>${m.device_edit_discard_body()}</p>
			</div>
			<footer class="ui-modal-footer">
				<button
					type="button"
					class="ui-button"
					data-variant="tonal"
					autofocus
					@click=${() => this._dialog("discard")?.close()}
				>
					${m.device_edit_discard_keep()}
				</button>
				<button
					type="button"
					class="ui-button device-edit-discard"
					@click=${() => this._dialog("discard")?.close("discard")}
				>
					${m.device_edit_discard_confirm()}
				</button>
			</footer>
		</dialog>`;
	}

	override render() {
		const titleId = `${this._id}-title`;
		// fields with an opened pull request are done, the rest stays editable
		const declarations = this.declarations.filter(
			({ id }) => !this._opened.some(({ field }) => field === id),
		);

		// takes the summary's place in the hero, the gallery stays as it is.
		// the fields say what they are, the heading is for screen readers.
		// Figma's "Edit summary" is the device description and "Edit specs"
		// the specifications: neither is a v1 field, so both are left out
		// until their traits exist. the why of a change is the per field
		// source in the summary dialog
		return html`<section class="device-edit" aria-labelledby=${titleId}>
			<h1 class="ui-visually-hidden" id=${titleId} tabindex="-1">
				${m.device_edit_title({ name: this.deviceName })}
			</h1>
			<edit-form
				.declarations=${declarations}
				.failed=${this._failed}
				.values=${this._values()}
				.submitLabel=${m.device_edit_submit()}
				compact
				actions="bar"
				@input=${this._onInput}
				@edit-form-submit=${this._onSubmit}
				@edit-form-cancel=${this._onCancel}
			></edit-form>
			${this._renderSummary()} ${this._renderDiscard()}
		</section>`;
	}
}

defineElementOnce("device-edit", DeviceEdit);

/** declarations in the order of the device's fields, unknown ids are skipped */
const joinFields = (
	fields: readonly IoDeviceEditField[],
	declarations: readonly Declaration[],
): Declaration[] =>
	fields.flatMap(({ id }) => {
		const declaration = declarations.find((candidate) => candidate.id === id);
		if (typeof declaration === "undefined") {
			console.warn(`skipping field <${id}> without a declaration`);
			return [];
		}
		return [declaration];
	});

let toasts = 0;
/** the Escape handler of each entry's toast, one at a time */
const toastKeys = new WeakMap<DeviceEditEntry, (e: KeyboardEvent) => void>();

/**
 * what was just proposed, as a toast in the dock: one pull request link per
 * changed field. nothing keeps it: after a reload the page shows the data as
 * it is until merged. after a partly failed submit it also says which fields
 * weren't submitted, and the editor stays open with them
 */
const showSubmittedToast = (
	entry: DeviceEditEntry,
	proposals: readonly IoProposal[],
	failed: readonly string[],
	declarations: readonly Declaration[],
): void => {
	const label = (field: string) => {
		const declaration = declarations.find(({ id }) => id === field);
		return typeof declaration !== "undefined"
			? localized(declaration.label)
			: field;
	};
	let host = entry.querySelector<HTMLElement>(".dp-toast-host");
	const fresh = host === null;
	if (host === null) {
		host = document.createElement("div");
		host.className = "dp-toast-host";
		entry.prepend(host);
	}
	const target = host;
	const id = `device-edit-toast-${toasts++}`;
	let expanded = false;
	// filled a frame after the live region is in the page, so it's announced
	let announce = !fresh;

	const close = () => {
		// a later toast starts over, with a fresh live region to announce
		hideSubmittedToast(entry);
		// back to "Edit page", or while editing to the action bar's first
		// enabled button: submit, or cancel once nothing is left to submit
		(entry.button?.checkVisibility() === true
			? entry.button
			: document.querySelector<HTMLElement>(
					"device-edit .edit-form-bar button:not(:disabled)",
				)
		)?.focus();
	};
	// Escape on "Edit page", right after the toast, closes it too
	const onEntryKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Escape" && e.target === entry.button) {
			close();
		}
	};
	const update = () =>
		render(
			renderSubmittedToast({
				id,
				opened: proposals.map(({ field, url }) => ({
					label: label(field),
					url,
				})),
				failed: failed.map(label),
				expanded,
				announce,
				onToggle: () => {
					expanded = !expanded;
					update();
				},
				onClose: close,
			}),
			target,
		);

	update();
	unlistenToast(entry);
	toastKeys.set(entry, onEntryKeyDown);
	entry.addEventListener("keydown", onEntryKeyDown);
	if (!announce) {
		requestAnimationFrame(() => {
			announce = true;
			update();
		});
	}
};

const unlistenToast = (entry: DeviceEditEntry): void => {
	const listener = toastKeys.get(entry);
	if (typeof listener !== "undefined") {
		entry.removeEventListener("keydown", listener);
		toastKeys.delete(entry);
	}
};

/** closes the toast, e.g. when a new edit starts */
const hideSubmittedToast = (entry: DeviceEditEntry): void => {
	entry.querySelector(".dp-toast-host")?.remove();
	unlistenToast(entry);
};

/** swaps the hero's summary for edit mode, and back when it's left */
export const openDeviceEdit = async (entry: DeviceEditEntry): Promise<void> => {
	const summary = document.querySelector<HTMLElement>("[data-device-summary]");
	if (summary === null || summary.hidden) {
		return;
	}

	const { declarations } = await getDeclarations();

	// a new edit replaces what was submitted before
	hideSubmittedToast(entry);

	const editor = document.createElement("device-edit");
	editor.deviceId = entry.deviceId;
	editor.deviceName = entry.deviceName;
	editor.fields = entry.fields;
	editor.declarations = joinFields(entry.fields, declarations);
	editor.onExit = (proposals) => {
		editor.remove();
		summary.hidden = false;
		if (typeof proposals !== "undefined" && proposals.length > 0) {
			showSubmittedToast(entry, proposals, [], declarations);
		} else {
			// e.g. the warning of a submit that opened nothing, then cancelled
			hideSubmittedToast(entry);
		}
		// the toast sits right before "Edit page", shift+tab reaches it
		entry.button?.focus({ preventScroll: true });
	};
	editor.onPartial = (opened, failed) => {
		showSubmittedToast(entry, opened, failed, declarations);
	};

	summary.hidden = true;
	summary.after(editor);
	await editor.updateComplete;
	editor.reveal();
};

declare global {
	interface HTMLElementTagNameMap {
		"device-edit": DeviceEdit;
	}
}
