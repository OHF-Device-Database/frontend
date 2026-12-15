import { html, nothing } from "lit";

import { m } from "../paraglide/messages.js";
import { getLocale } from "../paraglide/runtime.js";
import { icon } from "../utilities/presentation/icon.js";

/** a pull request that was opened, named by the field it changes */
export type SubmittedLink = { label: string; url: string };

export type SubmittedToast = {
	/** the pull requests opened so far */
	opened: readonly SubmittedLink[];
	/** labels of the fields whose pull request couldn't be opened */
	failed: readonly string[];
};

export type SubmittedToastView = SubmittedToast & {
	id: string;
	/** the list of pull requests is showing (two or more) */
	expanded: boolean;
	/** the live region is filled, see `showSubmittedToast` */
	announce: boolean;
	onToggle: () => void;
	onClose: () => void;
};

/** what the toast says: its title, and for a partial submit what happened */
export const submittedToastText = ({
	opened,
	failed,
}: SubmittedToast): { title: string; details: string[] } => {
	if (failed.length === 0) {
		return {
			title: m.device_edit_submitted_title(),
			details: [],
		};
	}
	return {
		title: m.device_edit_partial_title(),
		details: [
			...(opened.length > 0
				? [
						m.device_edit_partial_opened({
							fields: opened.map(({ label }) => label).join(", "),
						}),
					]
				: []),
			m.device_edit_partial_body({ fields: failed.join(", ") }),
		],
	};
};

const linkLabel = ({ label }: SubmittedLink) =>
	m.device_edit_submitted_link_label({ label });

/**
 * Figma's "Success Notification" (Edit Entry, 438:243748), docked above
 * "Edit page" or, while editing, above the action bar. one pull request is a
 * direct link, more are a disclosure listing them by field; the list opens
 * above the row, so the toast grows upward from the dock. it holds links, so
 * it stays until it's closed
 */
export const renderSubmittedToast = (view: SubmittedToastView) => {
	const { opened, failed, id, expanded } = view;
	const { title, details } = submittedToastText(view);
	const listId = `${id}-links`;
	const single = opened.length === 1 ? opened[0] : undefined;

	return html`<section
		class="dp-toast"
		data-tone=${failed.length > 0 ? "warning" : "success"}
		aria-labelledby=${`${id}-text`}
		@keydown=${(e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				view.onClose();
			}
		}}
	>
		${
			opened.length > 1
				? html`<div id=${listId} class="dp-toast-list" ?hidden=${!expanded}>
						<ul class="dp-toast-links">
							${opened.map(
								(link) =>
									html`<li>
										<a
											href=${link.url}
											target="_blank"
											rel="noopener"
											aria-label=${linkLabel(link)}
										>
											${link.label} ${icon("open", 14)}
										</a>
									</li>`,
							)}
						</ul>
					</div>`
				: nothing
		}
		<div class="dp-toast-main">
			<span class="dp-toast-icon" aria-hidden="true">
				${icon(failed.length > 0 ? "warning" : "check", 14)}
			</span>
			<div class="dp-toast-text" id=${`${id}-text`} role="status">
				${
					view.announce
						? html`<p class="dp-toast-title">${title}</p>
								${details.map(
									(detail) => html`<p class="dp-toast-detail">${detail}</p>`,
								)}`
						: nothing
				}
			</div>
			${
				typeof single !== "undefined"
					? html`<a
							class="dp-toast-action"
							href=${single.url}
							target="_blank"
							rel="noopener"
							aria-label=${linkLabel(single)}
						>
							${m.device_pending_view()} ${icon("open", 14)}
						</a>`
					: opened.length > 1
						? html`<button
								type="button"
								class="dp-toast-action"
								aria-expanded=${expanded ? "true" : "false"}
								aria-controls=${listId}
								@click=${view.onToggle}
							>
								${m.device_edit_submitted_view_all({ count: opened.length.toLocaleString(getLocale()) })}
								${icon("chevronDown", 14)}
							</button>`
						: nothing
			}
			<button
				type="button"
				class="ui-button dp-toast-close"
				data-variant="plain"
				data-size="sm"
				data-icon-only
				aria-label=${m.device_edit_submitted_close()}
				@click=${view.onClose}
			>
				${icon("x", 16)}
			</button>
		</div>
	</section>`;
};
