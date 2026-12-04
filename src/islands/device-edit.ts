import { navigate } from "astro:transitions/client";
import { html, LitElement, nothing, render } from "lit";
import { property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type { TransitionBeforePreparationEvent } from "astro:transitions/client";
import type { TemplateResult } from "lit";

import { getDeclarations, getResourceName } from "../io/declaration";
import { IoProposalsResponse } from "../io/proposal";
import { GitHubOperation } from "../io/vendor/github/operations";
import { GitHubSession } from "../io/vendor/github/session";
import { m } from "../paraglide/messages.js";
import deviceEditStylesheet from "../styles/device-edit.css?url";
import { defineElementOnce } from "../utilities/define-element.js";
import { saveEditDraft, takeEditDraft } from "../utilities/edit-draft.js";
import { fieldValue } from "../utilities/field-value.js";
import { parseList } from "../utilities/list-value.js";
import { localized } from "../utilities/localized.js";
import * as presentation from "../utilities/presentation";
import { icon } from "../utilities/presentation/icon.js";
import { EDIT_PARAM } from "./device-edit-entry";
import { notifyChange } from "./edit-field/events";
import { renderSubmittedToast } from "./submitted-toast";
import type { IoDeviceEditField, IoProposal } from "../io/proposal";
import type { Declaration } from "../types/declaration";
import type { EditDraft } from "../utilities/edit-draft.js";
import type { DeviceEditEntry } from "./device-edit-entry";
import type { EditForm } from "./edit-form.js";

import "./edit-form.js";

/** a changed field as the summary shows it */
type SummaryRow = {
	declaration: Declaration;
	current: string;
	proposed: TemplateResult | string;
};

type SubmitError =
	"session" | "unavailable" | "permission" | "generic" | undefined;

let instances = 0;

// edit mode styles, fetched only when the user enters edit mode
/** marks edit mode's history entry, see `DeviceEdit` */
const GUARD = "deviceEditGuard";
const atGuard = (): boolean =>
	(history.state as Record<string, unknown> | null)?.[GUARD] === true;

/**
 * steps back off edit mode's entry, onto the one under it, and gives that its
 * client router state back (the router leaves the step alone, it has none)
 */
const unwindGuard = (base: Record<string, unknown>): void => {
	const settle = () => {
		window.removeEventListener("popstate", settle);
		if (history.state === null) {
			history.replaceState(base, "");
		}
	};
	window.addEventListener("popstate", settle);
	history.back();
};

const stylesheet = (href: string): Promise<void> => {
	const existing = document.querySelector<HTMLLinkElement>(
		`link[rel="stylesheet"][href="${CSS.escape(href)}"]`,
	);
	if (existing !== null) {
		return Promise.resolve();
	}

	return new Promise((resolve, reject) => {
		const link = document.createElement("link");
		link.rel = "stylesheet";
		link.href = href;
		link.dataset["deviceEdit"] = "";
		link.addEventListener("load", () => resolve(), { once: true });
		link.addEventListener(
			"error",
			() => reject(new Error(`couldn't load <${href}>`)),
			{ once: true },
		);
		document.head.append(link);
	});
};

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
	/** fields whose acknowledgement is missing after a submit attempt */
	@state() private _unacknowledged: ReadonlySet<string> = new Set();
	/**
	 * after a partly failed submit: the pull requests that were opened, their
	 * fields leave the form, and the fields to submit again
	 */
	@state() private _opened: IoProposal[] = [];
	@state() private _failed: ReadonlySet<string> = new Set();

	/** called with the new proposals once submitted, or without when cancelled */
	onExit: ((proposals?: IoProposal[]) => void) | undefined;
	/** called after a partly failed submit, the editor stays open */
	onPartial:
		((opened: IoProposal[], failed: readonly string[]) => void) | undefined;

	private readonly _id = `device-edit-${instances++}`;
	private _formData: FormData | undefined;
	/** per-field source text and acknowledgements, keyed by declaration id */
	private _sources = new Map<string, string>();
	private _acknowledged = new Set<string>();
	/** set once changes were submitted or discarded, the guards let go */
	private _leaving = false;

	protected override createRenderRoot(): HTMLElement {
		return this;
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
		window.addEventListener("beforeunload", this._onBeforeUnload);
		document.addEventListener(
			"astro:before-preparation",
			this._onBeforePreparation,
		);
		// a history entry of its own, so Back leaves edit mode here first and
		// can ask before dropping changes. same address, so the tabs and the
		// address stay as they are. the entry under it holds no state while
		// editing: the client router then leaves Back to it alone instead of
		// loading the page again; its state comes back when edit mode ends
		const base = { ...(history.state as Record<string, unknown> | null) };
		Reflect.deleteProperty(base, GUARD);
		this._baseState = base;
		// every editor its own pair, also over a guard left in Forward history
		history.replaceState(null, "");
		history.pushState({ ...base, [GUARD]: true }, "");
		window.addEventListener("popstate", this._onPopState);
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
		window.removeEventListener("popstate", this._onPopState);
	}

	/**
	 * edit mode ends on this page (cancel, submit): its history entry goes
	 * too, so Back in view mode leaves the page as before. not on the way to
	 * another page, whose entry the client router is about to add
	 */
	releaseHistory(): void {
		if (!this._historyReleased && atGuard()) {
			unwindGuard(this._baseState);
		}
		this._historyReleased = true;
	}
	private _historyReleased = false;

	/** the client router's state of the entry under edit mode's own */
	private _baseState: Record<string, unknown> = {};

	private _onPopState = (): void => {
		// only the entry under edit mode's own has no state (see above): any
		// other, e.g. a tab's jump or Back to edit mode's entry, keeps editing
		if (history.state !== null) {
			return;
		}
		if (this._dirty) {
			// stays, and asks; discarding goes back from there
			history.pushState({ ...this._baseState, [GUARD]: true }, "");
			this._pendingNavigation = undefined;
			this._pendingBack = true;
			this._dialog("discard")?.showModal();
			return;
		}
		// nothing to lose: leave edit mode and go back as Back would have
		history.replaceState(this._baseState, "");
		this._historyReleased = true;
		this._leaving = true;
		this.onExit?.(this._opened);
		history.back();
	};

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
	 * phone, where the photos come first, then moves focus to the heading,
	 * which says where the user is. the scroll leaves room for the header
	 * and the docked actions (scroll padding in device-page.css)
	 */
	/** puts back edits kept across a sign-in */
	async restore(draft: EditDraft | undefined): Promise<void> {
		const form = this._form;
		if (typeof draft === "undefined" || form === null) {
			return;
		}
		await form.updateComplete;
		for (const [id, value] of Object.entries(draft.values)) {
			const field = form.field(id);
			if (typeof field !== "undefined") {
				field.value = value;
				notifyChange(field);
			}
		}
		this._sources = new Map(Object.entries(draft.sources));
	}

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

	// links on the page are soft navigations, ask before dropping changes.
	// back and forward can't be held up, the history entry already changed
	private _pendingNavigation: URL | undefined;
	/** Back was pressed with changes, the discard dialog asks */
	private _pendingBack = false;
	private _onBeforePreparation = (e: Event): void => {
		const event = e as TransitionBeforePreparationEvent;
		if (!this._dirty || event.navigationType === "traverse") {
			return;
		}
		event.preventDefault();
		this._pendingNavigation = event.to;
		this._dialog("discard")?.showModal();
	};

	private _values(): Record<string, string> {
		return Object.fromEntries(this.fields.map(({ id, value }) => [id, value]));
	}

	private async _proposedDisplay(
		declaration: Declaration,
		value: string,
	): Promise<TemplateResult | string> {
		switch (declaration.type) {
			case "text":
				return value;
			case "toggle":
				return value === "true" || value === "false"
					? presentation.declarationToggle(declaration.id, value).label
					: value;
			case "picker": {
				if (declaration.resource === "none") {
					const option = declaration.options.find(({ id }) => id === value);
					return typeof option !== "undefined"
						? localized(option.title)
						: value;
				}
				const { resource } = declaration;
				const name = async (id: string) =>
					(await getResourceName(resource, id).catch(() => undefined)) ?? id;
				// a list in order, the main one first, as the current value reads
				return declaration.multiple === true
					? (await Promise.all(parseList(value).map(name))).join(", ")
					: name(value);
			}
			// not offered in this version, see `joinFields`
			case "photos":
				return value;
		}
	}

	private _currentDisplay(declaration: Declaration): string {
		const field = this.fields.find(({ id }) => id === declaration.id);
		if (typeof field === "undefined" || field.value === "") {
			return m.edit_field_unset();
		}
		if (declaration.type === "picker" && declaration.resource === "none") {
			const option = declaration.options.find(({ id }) => id === field.value);
			return typeof option !== "undefined"
				? localized(option.title)
				: field.value;
		}
		if (
			declaration.type === "toggle" &&
			(field.value === "true" || field.value === "false")
		) {
			return presentation.declarationToggle(declaration.id, field.value).label;
		}
		return field.label ?? field.value;
	}

	// valid changes, shown for a last look before they're submitted
	private _onSubmit = async (e: CustomEvent<FormData>): Promise<void> => {
		const form = this._form;
		if (form === null) {
			return;
		}
		this._formData = e.detail;
		const changed = this.declarations.filter(({ id }) => form.changed.has(id));
		this._summary = await Promise.all(
			changed.map(async (declaration) => ({
				declaration,
				current: this._currentDisplay(declaration),
				proposed: await this._proposedDisplay(
					declaration,
					fieldValue(declaration, form.field(declaration.id)?.value ?? ""),
				),
			})),
		);
		this._submitError = undefined;
		this._unacknowledged = new Set();
		await this.updateComplete;
		this._dialog("summary")?.showModal();
	};

	private _onCancel = (): void => {
		if (this._dirty) {
			this._pendingNavigation = undefined;
			this._dialog("discard")?.showModal();
		} else {
			this.onExit?.(this._opened);
		}
	};

	private _discard = (): void => {
		const to = this._pendingNavigation;
		const back = this._pendingBack;
		this._pendingNavigation = undefined;
		this._pendingBack = false;
		this._dialog("discard")?.close();
		this._leaving = true;
		if (back) {
			// one step past edit mode's entry and the one under it, as Back
			// would have gone
			this._historyReleased = true;
			this.onExit?.(this._opened);
			history.go(-2);
			return;
		}
		if (typeof to !== "undefined") {
			void navigate(to.href);
			return;
		}
		this.onExit?.(this._opened);
	};

	private _keepEditing = (): void => {
		this._pendingNavigation = undefined;
		this._pendingBack = false;
		this._dialog("discard")?.close();
	};

	private _submitSummary = async (e: SubmitEvent): Promise<void> => {
		e.preventDefault();
		if (this._submitting || typeof this._formData === "undefined") {
			return;
		}
		const summaryForm = e.currentTarget as HTMLFormElement;
		const extra = new FormData(summaryForm);

		const unacknowledged = new Set(
			this._summary.flatMap(({ declaration }) =>
				typeof declaration.acknowledgement !== "undefined" &&
				extra.get(`acknowledge.${declaration.id}`) !== "true"
					? [declaration.id]
					: [],
			),
		);
		this._unacknowledged = unacknowledged;
		if (unacknowledged.size > 0) {
			await this.updateComplete;
			summaryForm
				.querySelector<HTMLInputElement>(
					`[name="acknowledge.${CSS.escape([...unacknowledged][0] ?? "")}"]`,
				)
				?.focus();
			return;
		}

		// only what changed, the server compares the rest anyway
		const changed = new Set(
			this._summary.map(({ declaration }) => declaration.id),
		);
		const body = new FormData();
		for (const [key, value] of this._formData) {
			if (changed.has(key)) {
				body.append(key, value);
			}
		}
		for (const [key, value] of extra) {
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
			const { proposals, failed = [] } = result.data;
			// a retry answers with the pull requests opened before, once each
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

	private _signIn = (): void => {
		// the edits come back after signing in (openDeviceEdit)
		const form = this._form;
		saveEditDraft(sessionStorage, this.deviceId, {
			values: Object.fromEntries(
				[...(form?.changed ?? [])].map((id) => [
					id,
					form?.field(id)?.value ?? "",
				]),
			),
			sources: Object.fromEntries(this._sources),
		});
		this._leaving = true;
		const url = new URL(window.location.href);
		url.searchParams.set(EDIT_PARAM, "");
		GitHubSession.signIn(url.pathname + url.search);
	};

	private _renderSummary() {
		const titleId = `${this._id}-summary-title`;
		const errorId = `${this._id}-summary-error`;

		return html`<dialog
			id="${this._id}-summary"
			class="ui-modal device-edit-summary"
			aria-labelledby=${titleId}
			aria-busy=${this._submitting ? "true" : nothing}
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
								const ackErrorId = `${rowId}-ack-error`;
								const unacknowledged = this._unacknowledged.has(declaration.id);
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
												.value=${this._sources.get(declaration.id) ?? ""}
												@input=${(e: Event) => {
													this._sources.set(
														declaration.id,
														(e.currentTarget as HTMLInputElement).value,
													);
												}}
											/>
										</div>
									</div>
									${
										typeof declaration.acknowledgement !== "undefined"
											? html`<div class="device-edit-summary-ack">
													<label class="ui-checkbox">
														<input
															type="checkbox"
															class="ui-checkbox-input"
															name="acknowledge.${declaration.id}"
															value="true"
															required
															.checked=${this._acknowledged.has(declaration.id)}
															aria-invalid=${unacknowledged ? "true" : nothing}
															aria-describedby=${unacknowledged ? ackErrorId : nothing}
															@change=${(e: Event) => {
																const checked = (
																	e.currentTarget as HTMLInputElement
																).checked;
																if (checked) {
																	this._acknowledged.add(declaration.id);
																	const rest = new Set(this._unacknowledged);
																	rest.delete(declaration.id);
																	this._unacknowledged = rest;
																} else {
																	this._acknowledged.delete(declaration.id);
																}
															}}
														/>
														<span
															>${localized(declaration.acknowledgement)}</span
														>
													</label>
													<p class="device-edit-error" id=${ackErrorId}>
														${
															unacknowledged
																? html`${icon("warning")}
																	${m.device_edit_summary_acknowledge_required()}`
																: nothing
														}
													</p>
												</div>`
											: nothing
									}
								</li>`;
							},
						)}
					</ul>
					<div class="device-edit-summary-error" id=${errorId} role="alert">
						${
							this._submitError === "session"
								? html`<p>
											${icon("warning")} ${m.device_edit_error_session()}
										</p>
										<button
											type="button"
											class="ui-button"
											data-variant="ghost"
											@click=${this._signIn}
										>
											${m.device_edit_error_sign_in()}
										</button>`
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
			@cancel=${() => {
				this._pendingNavigation = undefined;
				this._pendingBack = false;
			}}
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
					@click=${this._keepEditing}
				>
					${m.device_edit_discard_keep()}
				</button>
				<button
					type="button"
					class="ui-button device-edit-discard"
					@click=${this._discard}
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
				@edit-form-submit=${this._onSubmit}
				@edit-form-cancel=${this._onCancel}
			></edit-form>
			${this._renderSummary()} ${this._renderDiscard()}
		</section>`;
	}
}

defineElementOnce("device-edit", DeviceEdit);

/**
 * declarations in the order of the device's fields, unknown ids are skipped.
 * photos aren't edited in this version, the gallery stays view only
 */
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
		return declaration.type === "photos" ? [] : [declaration];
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

	const [{ declarations }] = await Promise.all([
		getDeclarations(),
		stylesheet(deviceEditStylesheet),
	]);

	// a new edit replaces what was submitted before
	hideSubmittedToast(entry);

	const editor = document.createElement("device-edit");
	editor.deviceId = entry.deviceId;
	editor.deviceName = entry.deviceName;
	editor.fields = entry.fields;
	editor.declarations = joinFields(entry.fields, declarations);
	editor.onExit = (proposals) => {
		editor.releaseHistory();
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
	await editor.restore(takeEditDraft(sessionStorage, entry.deviceId));
	editor.reveal();
};

declare global {
	interface HTMLElementTagNameMap {
		"device-edit": DeviceEdit;
	}
}
