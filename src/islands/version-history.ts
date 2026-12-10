import { html, LitElement, nothing } from "lit";
import { property } from "lit/decorators.js";
import { createRef, ref } from "lit/directives/ref.js";

import { m } from "../paraglide/messages.js";
import { getLocale } from "../paraglide/runtime.js";
import { defineElementOnce } from "../utilities/define-element.js";
import { icon } from "../utilities/presentation/icon.js";

export interface VersionEntry {
	version: string;
	current: boolean;
	installs?: number | undefined;
}

let instances = 0;

/**
 * the device page's software versions: a link that opens them in a modal.
 * a native <dialog>, so focus moves in, stays in and Escape closes it
 */
export class VersionHistory extends LitElement {
	@property({ type: Array }) entries: VersionEntry[] = [];
	@property() label = m.version_history_show();

	private readonly _id = `version-history-${instances++}`;
	private readonly _dialog = createRef<HTMLDialogElement>();
	private readonly _opener = createRef<HTMLButtonElement>();

	protected override createRenderRoot(): HTMLElement {
		return this;
	}

	private _open = (): void => {
		this._dialog.value?.showModal();
	};

	private _close = (): void => {
		this._dialog.value?.close();
	};

	// focus goes back to the link whichever way the dialog was closed
	private _onClose = (): void => {
		this._opener.value?.focus();
	};

	// a click on the backdrop lands on the dialog itself
	private _onClick = (e: MouseEvent): void => {
		if (e.target === e.currentTarget) {
			this._close();
		}
	};

	override render() {
		if (this.entries.length === 0) {
			return nothing;
		}
		const titleId = `${this._id}-title`;

		return html`
			<button
				type="button"
				class="version-link"
				aria-haspopup="dialog"
				${ref(this._opener)}
				@click=${this._open}
			>
				${this.label}
			</button>
			<dialog
				class="ui-modal vh-dialog"
				data-size="sm"
				aria-labelledby=${titleId}
				${ref(this._dialog)}
				@close=${this._onClose}
				@click=${this._onClick}
			>
				<header class="ui-modal-header">
					<h2 class="ui-modal-title" id=${titleId}>
						${m.version_history_title()}
					</h2>
					<button
						type="button"
						class="ui-button"
						data-variant="plain"
						data-icon-only
						aria-label=${m.version_history_close()}
						@click=${this._close}
					>
						${icon("x", 20)}
					</button>
				</header>
				<div class="ui-modal-body">
					<ol class="vh-timeline">
						${this.entries.map(
							(entry) => html`
								<li class=${entry.current ? "vh-item is-current" : "vh-item"}>
									<span class="vh-dot" aria-hidden="true"></span>
									<div class="vh-body">
										<div class="vh-ver">
											<span class="vh-mono">${entry.version}</span>
											${
												entry.current
													? html`<span class="vh-badge">
															${m.version_history_current()}
														</span>`
													: nothing
											}
										</div>
										${
											entry.installs
												? html`<div class="vh-meta">
														${m.version_history_installs({
															count: entry.installs.toLocaleString(getLocale()),
														})}
													</div>`
												: nothing
										}
									</div>
								</li>
							`,
						)}
					</ol>
				</div>
			</dialog>
		`;
	}
}

defineElementOnce("version-history", VersionHistory);

declare global {
	interface HTMLElementTagNameMap {
		"version-history": VersionHistory;
	}
}
