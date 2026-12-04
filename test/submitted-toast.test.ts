import { describe, test } from "vitest";

import {
	renderSubmittedToast,
	submittedToastText,
} from "../src/islands/submitted-toast";
import { renderToHtml } from "../src/utilities/ssr";
import type {
	SubmittedLink,
	SubmittedToast,
} from "../src/islands/submitted-toast";

const pr = (label: string, number: number): SubmittedLink => ({
	label,
	url: `https://github.com/org/data/pull/${number}`,
});

const toast = (
	state: SubmittedToast,
	{ expanded = false, announce = true } = {},
) =>
	renderToHtml(
		renderSubmittedToast({
			...state,
			id: "toast",
			expanded,
			announce,
			onToggle: () => undefined,
			onClose: () => undefined,
		}),
	);

describe("submittedToastText", () => {
	test("counts what was submitted", (t) => {
		t.expect(
			submittedToastText({ opened: [pr("Name", 1)], failed: [] }),
		).toEqual({ title: "Change submitted for review", details: [] });
		t.expect(
			submittedToastText({
				opened: [pr("Name", 1), pr("Brand", 2), pr("Categories", 3)],
				failed: [],
			}).title,
		).toBe("3 changes submitted for review");
	});

	test("says what was and wasn't submitted after a partial failure", (t) => {
		t.expect(
			submittedToastText({
				opened: [pr("Brand", 1), pr("Categories", 2)],
				failed: ["Name"],
			}),
		).toEqual({
			title: "Some changes weren't submitted",
			details: [
				"Submitted for review: Brand, Categories.",
				"Not submitted: Name. Check the marked fields and submit again.",
			],
		});
		t.expect(
			submittedToastText({ opened: [], failed: ["Name", "Brand"] }).details,
		).toEqual([
			"Not submitted: Name, Brand. Check the marked fields and submit again.",
		]);
	});
});

describe("renderSubmittedToast", () => {
	test("links one pull request directly", (t) => {
		const html = toast({ opened: [pr("Name", 7)], failed: [] });
		t.expect(html).toContain('href="https://github.com/org/data/pull/7"');
		t.expect(html).toContain(
			'aria-label="View the pull request for Name (opens in a new tab)"',
		);
		t.expect(html).toContain("View pull request");
		t.expect(html).not.toContain("aria-expanded");
		t.expect(html).not.toContain("dp-toast-list");
	});

	test("folds two or more pull requests behind a disclosure", (t) => {
		const opened = [
			pr("Brand", 1),
			pr("Categories", 2),
			pr("Name", 3),
			pr("Local operation", 4),
		];
		const closed = toast({ opened, failed: [] });
		t.expect(closed).toContain("View 4 pull requests");
		t.expect(closed).toContain('aria-expanded="false"');
		t.expect(closed).toContain('aria-controls="toast-links"');
		t.expect(closed).toMatch(/id="toast-links" class="dp-toast-list"\s+hidden/);
		// named by their field
		for (const [index, { label }] of opened.entries()) {
			t.expect(closed).toContain(
				`aria-label="View the pull request for ${label} (opens in a new tab)"`,
			);
			t.expect(closed).toContain(`pull/${index + 1}"`);
		}

		const open = toast({ opened, failed: [] }, { expanded: true });
		t.expect(open).toContain('aria-expanded="true"');
		t.expect(open).not.toMatch(/class="dp-toast-list"\s+hidden/);
	});

	test("fills its live region only once announced", (t) => {
		const state = { opened: [pr("Name", 1)], failed: [] };
		const quiet = toast(state, { announce: false });
		t.expect(quiet).toContain('role="status"');
		t.expect(quiet).not.toContain("Change submitted for review");
		t.expect(toast(state)).toContain("Change submitted for review");
	});

	test("warns after a partial failure, with what was opened", (t) => {
		const html = toast({ opened: [pr("Brand", 1)], failed: ["Name"] });
		t.expect(html).toContain('data-tone="warning"');
		t.expect(html).toContain("Some changes weren&#39;t submitted");
		t.expect(html).toContain("Not submitted: Name.");
		t.expect(html).toContain('href="https://github.com/org/data/pull/1"');

		const none = toast({ opened: [], failed: ["Name"] });
		t.expect(none).not.toContain("dp-toast-action");
		t.expect(none).toContain('aria-label="Close"');
	});
});
