/**
 * which in-page tab is active: the last section whose top has reached the
 * reading line, under the sticky header and tabs. above the first section,
 * e.g. while the page's hero is in view, the first tab is
 */
export const activeSectionIndex = (
	tops: readonly number[],
	line: number,
	/** scrolled to the end: a short last section can't reach the line, so it's active */
	atEnd = false,
): number => {
	if (atEnd && tops.length > 0) {
		return tops.length - 1;
	}
	let active = 0;
	tops.forEach((top, index) => {
		if (top <= line) {
			active = index;
		}
	});
	return active;
};

/**
 * the horizontal scroll that brings a tab into view in a scrolling tab list,
 * or `undefined` when it's already in view
 */
export const scrollLeftToReveal = (
	tab: { left: number; width: number },
	list: { scrollLeft: number; width: number },
	inset = 0,
): number | undefined => {
	const start = tab.left - inset;
	const end = tab.left + tab.width + inset;
	if (start < list.scrollLeft) {
		return Math.max(0, start);
	}
	if (end > list.scrollLeft + list.width) {
		return end - list.width;
	}
	return undefined;
};
