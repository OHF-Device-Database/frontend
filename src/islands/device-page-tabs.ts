import { defineElementOnce } from "../utilities/define-element.js";
import {
	activeSectionIndex,
	scrollLeftToReveal,
} from "../utilities/page-tabs.js";

/** below an anchor jump's landing spot, see `scroll-margin-top` in device-page.css */
const LINE_BELOW_TABS_PX = 16;

/**
 * the device page's in-page tabs follow the scroll: the tab of the section
 * being read gets `aria-current`. without js the first tab keeps it
 */
export class DevicePageTabs extends HTMLElement {
	private _frame = 0;
	private _jumpTimer = 0;

	private get _links(): HTMLAnchorElement[] {
		return [...this.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
	}

	connectedCallback(): void {
		window.addEventListener("scroll", this._onScroll, { passive: true });
		this.addEventListener("click", this._onClick);
		this._onScroll();
	}

	disconnectedCallback(): void {
		window.removeEventListener("scroll", this._onScroll);
		this.removeEventListener("click", this._onClick);
		clearTimeout(this._jumpTimer);
		this._jumpTimer = 0;
		cancelAnimationFrame(this._frame);
	}

	private _onScroll = (): void => {
		if (this._jumpTimer) {
			this._waitForJump();
			return;
		}
		cancelAnimationFrame(this._frame);
		this._frame = requestAnimationFrame(this._update);
	};

	// Keep the clicked tab selected until scrolling settles, even if interrupted.
	private _waitForJump(): void {
		clearTimeout(this._jumpTimer);
		this._jumpTimer = window.setTimeout(() => {
			this._jumpTimer = 0;
			this._update();
		}, 120);
	}

	private _update = (): void => {
		const links = this._links;
		const tops = links.map(
			(link) =>
				document.getElementById(link.hash.slice(1))?.getBoundingClientRect()
					.top ?? Infinity,
		);
		const line =
			(this.closest("nav") ?? this).getBoundingClientRect().bottom +
			LINE_BELOW_TABS_PX;
		const atEnd =
			window.innerHeight + window.scrollY >=
			document.documentElement.scrollHeight - 2;
		const active = links[activeSectionIndex(tops, line, atEnd)];
		if (typeof active !== "undefined") {
			this._setActive(active);
		}
	};

	// focus moves to the section, so keyboard and screen reader users
	// continue from there
	private _onClick = (e: MouseEvent): void => {
		const link = (e.target as Element).closest<HTMLAnchorElement>("a");
		const section =
			link === null ? null : document.getElementById(link.hash.slice(1));
		if (link !== null && section !== null) {
			cancelAnimationFrame(this._frame);
			this._waitForJump();
			this._setActive(link);
			section.focus({ preventScroll: true });
		}
	};

	private _setActive(active: HTMLAnchorElement): void {
		for (const link of this._links) {
			if (link === active) {
				link.setAttribute("aria-current", "true");
			} else {
				link.removeAttribute("aria-current");
			}
		}
		// phones scroll the tabs sideways, keep the active one in view
		const list = active.closest("ul");
		if (list !== null && list.scrollWidth > list.clientWidth) {
			const left = scrollLeftToReveal(
				{
					left: active.offsetLeft - list.offsetLeft,
					width: active.offsetWidth,
				},
				{ scrollLeft: list.scrollLeft, width: list.clientWidth },
				16,
			);
			if (typeof left !== "undefined") {
				list.scrollLeft = left;
			}
		}
	}
}

defineElementOnce("device-page-tabs", DevicePageTabs);

declare global {
	interface HTMLElementTagNameMap {
		"device-page-tabs": DevicePageTabs;
	}
}
