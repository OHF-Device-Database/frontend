import { describe, test } from "vitest";

import {
	activeSectionIndex,
	scrollLeftToReveal,
} from "../src/utilities/page-tabs";

describe("the active tab follows the scroll", () => {
	const line = 140;

	test("the first tab while every section is below the line", (t) => {
		t.expect(activeSectionIndex([600, 1200, 1800, 2400], line)).toBe(0);
	});

	test("the last section whose top reached the line", (t) => {
		t.expect(activeSectionIndex([-500, 100, 700, 1300], line)).toBe(1);
		t.expect(activeSectionIndex([-1500, -900, -300, 300], line)).toBe(2);
	});

	test("a section that just landed on the line, as after a tab's jump", (t) => {
		t.expect(activeSectionIndex([-600, line, 900], line)).toBe(1);
	});

	test("the last section at the page's end", (t) => {
		t.expect(activeSectionIndex([-2000, -1400, -800, -100], line)).toBe(3);
	});

	test("the last section once scrolled to the end, even below the line", (t) => {
		t.expect(activeSectionIndex([-1400, -800, -100, 400], line, true)).toBe(3);
	});

	test("the first tab without sections", (t) => {
		t.expect(activeSectionIndex([], line)).toBe(0);
	});
});

describe("the active tab scrolls into view in a scrolling tab list", () => {
	const list = { scrollLeft: 0, width: 300 };

	test("stays put when the tab is in view", (t) => {
		t.expect(
			scrollLeftToReveal({ left: 100, width: 80 }, list, 16),
		).toBeUndefined();
	});

	test("scrolls right to a tab past the end", (t) => {
		t.expect(scrollLeftToReveal({ left: 280, width: 100 }, list, 16)).toBe(96);
	});

	test("scrolls back left to a tab before the start", (t) => {
		t.expect(
			scrollLeftToReveal(
				{ left: 40, width: 80 },
				{ scrollLeft: 200, width: 300 },
				16,
			),
		).toBe(24);
	});

	test("never scrolls before the start", (t) => {
		t.expect(
			scrollLeftToReveal(
				{ left: 4, width: 80 },
				{ scrollLeft: 100, width: 300 },
				16,
			),
		).toBe(0);
	});
});
