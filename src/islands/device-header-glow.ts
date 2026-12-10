/*
 * the device page's header paints the page's glow itself (device-page.css),
 * lined up with the glow behind the hero, so it can stay opaque: nothing
 * scrolls through it, and it stays the page's colour all the way down. it needs
 * where the glow's box is, measured when the layout changes size, and the
 * scroll position, written once a frame without reading the layout:
 * - `--dp-glow-box` on the root: the glow box's height, header and hero
 * - `--dp-glow-y` on the header: the box's top in the header's coordinates
 */

let stop: (() => void) | undefined;

const start = (): void => {
	stop?.();
	stop = undefined;
	const header = document.querySelector<HTMLElement>("[data-appnav]");
	const hero = document.querySelector<HTMLElement>(".device-page .dp-hero");
	if (header === null || hero === null) {
		return;
	}

	// document positions, from the last measure
	let glowTop = 0;
	let headerFlowTop = 0;
	/** phones: the header scrolls with the page (device-page.css) */
	let sticky = true;
	let frame = 0;

	const paint = (): void => {
		frame = 0;
		// measured and placed: the header can draw the glow now
		header.toggleAttribute("data-dp-glow", true);
		const scroll = window.scrollY;
		// the header is sticky at the top: in flow until the page reaches it
		const past = sticky ? Math.max(0, scroll - headerFlowTop) : 0;
		const headerTop = headerFlowTop + past;
		header.style.setProperty("--dp-glow-y", `${glowTop - headerTop}px`);
	};
	const schedule = (): void => {
		if (frame === 0) {
			frame = requestAnimationFrame(paint);
		}
	};
	const measure = (): void => {
		const navHeight =
			Number.parseFloat(
				getComputedStyle(document.documentElement).getPropertyValue("--nav-h"),
			) || header.offsetHeight;
		const heroTop = hero.getBoundingClientRect().top + window.scrollY;
		// the hero's border image reaches up past the header by 2px
		glowTop = heroTop - navHeight - 2;
		headerFlowTop = heroTop - header.offsetHeight;
		sticky = getComputedStyle(header).position === "sticky";
		document.documentElement.style.setProperty(
			"--dp-glow-box",
			`${hero.offsetHeight + navHeight + 2}px`,
		);
		schedule();
	};

	// the banner closing, edit mode, photos loading and the window all
	// change the body's size
	const observer = new ResizeObserver(measure);
	observer.observe(document.body);
	window.addEventListener("scroll", schedule, { passive: true });
	measure();

	stop = () => {
		observer.disconnect();
		window.removeEventListener("scroll", schedule);
		cancelAnimationFrame(frame);
		document.documentElement.style.removeProperty("--dp-glow-box");
		header.style.removeProperty("--dp-glow-y");
		header.removeAttribute("data-dp-glow");
	};
};

document.addEventListener("astro:page-load", start);
document.addEventListener("astro:before-swap", () => {
	stop?.();
	stop = undefined;
});

export {};
