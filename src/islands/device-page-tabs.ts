import { defineElementOnce } from "../utilities/define-element.js";
import {
	activeSectionIndex,
	scrollLeftToReveal,
} from "../utilities/page-tabs.js";

/** below an anchor jump's landing spot, see `scroll-margin-top` in device-page.css */
const LINE_BELOW_TABS_PX = 16;
/** a jump that doesn't scroll (already there) fires no `scrollend` */
const JUMP_TIMEOUT_MS = 1500;

/**
 * the device page's in-page tabs follow the scroll: the tab of the section
 * being read gets `aria-current`. without js the first tab keeps it, as
 * rendered. one intersection observer watches a one pixel line under the
 * sticky tabs, and `scrollend` checks the page's end, so nothing runs on
 * every scroll event
 */
export class DevicePageTabs extends HTMLElement {
	private _observer: IntersectionObserver | undefined;
	private _frame = 0;
	/**
	 * the tab of an in-page jump while it glides (smooth scrolling): the
	 * sections it passes don't take the mark, `scrollend` hands back
	 */
	private _jump: HTMLAnchorElement | undefined;
	private _jumpTimer: ReturnType<typeof setTimeout> | undefined;

	private get _links(): HTMLAnchorElement[] {
		return [...this.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
	}

	/** each tab with the section it jumps to, tabs without one are left out */
	private get _targets(): { link: HTMLAnchorElement; section: HTMLElement }[] {
		return this._links.flatMap((link) => {
			const section = document.getElementById(
				decodeURIComponent(link.hash.slice(1)),
			);
			return section !== null ? [{ link, section }] : [];
		});
	}

	/** where a section counts as being read, from the top of the window */
	private get _line(): number {
		const nav = this.closest("nav") ?? this;
		return nav.getBoundingClientRect().bottom + LINE_BELOW_TABS_PX;
	}

	connectedCallback(): void {
		this._observe();
		window.addEventListener("resize", this._onResize, { passive: true });
		// once per scroll, for reaching the end without crossing the line
		window.addEventListener("scrollend", this._onScrollEnd, { passive: true });
		// the tabs and other in-page links, e.g. "View all specs"
		document.addEventListener("click", this._onClick);
	}

	disconnectedCallback(): void {
		this._observer?.disconnect();
		this._observer = undefined;
		cancelAnimationFrame(this._frame);
		window.removeEventListener("resize", this._onResize);
		window.removeEventListener("scrollend", this._onScrollEnd);
		document.removeEventListener("click", this._onClick);
		clearTimeout(this._jumpTimer);
	}

	private _observe(): void {
		this._observer?.disconnect();
		if (typeof IntersectionObserver === "undefined") {
			return;
		}
		// the tabs stick under the header, so their bottom is the line once
		// they stick, which is when there's a section to follow
		const nav = this.closest("nav") ?? this;
		// what's stuck above the tabs: the header, or nothing on phones
		const header = parseFloat(
			getComputedStyle(document.documentElement).getPropertyValue(
				"--dp-sticky-top",
			),
		);
		const line =
			(Number.isFinite(header) ? header : 0) +
			nav.getBoundingClientRect().height +
			LINE_BELOW_TABS_PX;
		const below = Math.max(0, window.innerHeight - line - 1);
		this._observer = new IntersectionObserver(this._update, {
			rootMargin: `-${line}px 0px -${below}px 0px`,
		});
		// sections cross the line as the user scrolls. what's around the tabs
		// too, so a jump that lands the line outside every section, e.g. to
		// the page's end or back to the top, still reports a change
		for (const element of [
			...this._targets.map(({ section }) => section),
			nav.previousElementSibling,
			nav.nextElementSibling,
		]) {
			if (element !== null) {
				this._observer.observe(element);
			}
		}
	}

	private _onResize = (): void => {
		cancelAnimationFrame(this._frame);
		this._frame = requestAnimationFrame(() => {
			this._observe();
		});
	};

	private _onScrollEnd = (): void => {
		this._endJump();
		this._update();
	};

	private _endJump(): void {
		clearTimeout(this._jumpTimer);
		this._jump = undefined;
	}

	private _update = (): void => {
		if (typeof this._jump !== "undefined") {
			return;
		}
		const line = this._line;
		const targets = this._targets;
		const tops = targets.map(
			({ section }) => section.getBoundingClientRect().top,
		);
		// a short last section never reaches the line, so the page's end is its
		const root = document.documentElement;
		const atEnd = window.innerHeight + window.scrollY >= root.scrollHeight - 2;
		const target = targets[activeSectionIndex(tops, line, atEnd)];
		if (typeof target !== "undefined") {
			this._setActive(target.link);
		}
	};

	// the jump lands the section under the tabs: mark its tab right away and
	// keep it while the page glides there. the browser scrolls and sets the
	// hash; focus moves to the section, so keyboard and screen reader users
	// continue from there
	private _onClick = (e: MouseEvent): void => {
		const link = (e.target as Element | null)?.closest<HTMLAnchorElement>(
			'a[href^="#"]',
		);
		// the client router takes in-page links (it prevents the default and
		// scrolls itself), so `defaultPrevented` says nothing here
		if (
			link === null ||
			link === undefined ||
			link.pathname !== window.location.pathname ||
			e.button !== 0 ||
			e.metaKey ||
			e.ctrlKey ||
			e.shiftKey ||
			e.altKey
		) {
			return;
		}
		const target = this._targets.find(
			({ section }) => section.id === decodeURIComponent(link.hash.slice(1)),
		);
		if (typeof target === "undefined") {
			return;
		}
		this._setActive(target.link);
		this._endJump();
		this._jump = target.link;
		this._jumpTimer = setTimeout(() => {
			this._endJump();
			this._update();
		}, JUMP_TIMEOUT_MS);
		target.section.focus({ preventScroll: true });
	};

	private _setActive(active: HTMLAnchorElement): void {
		if (active.getAttribute("aria-current") === "true") {
			return;
		}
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
