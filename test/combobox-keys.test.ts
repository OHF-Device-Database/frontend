import { describe, test } from "vitest";

import { comboboxKeyAction } from "../src/islands/edit-field/combobox-keys";

const closed = { open: false, active: -1, count: 5 };
const open = { open: true, active: -1, count: 5 };

describe("arrows move through the options", () => {
	test("Down opens a closed list", (t) => {
		t.expect(comboboxKeyAction("ArrowDown", closed)).toEqual({ type: "open" });
	});

	test("Down goes to the first option, then the next", (t) => {
		t.expect(comboboxKeyAction("ArrowDown", open)).toEqual({
			type: "move",
			index: 0,
		});
		t.expect(comboboxKeyAction("ArrowDown", { ...open, active: 2 })).toEqual({
			type: "move",
			index: 3,
		});
	});

	test("Down stays on the last option", (t) => {
		t.expect(comboboxKeyAction("ArrowDown", { ...open, active: 4 })).toEqual({
			type: "move",
			index: 4,
		});
	});

	test("Alt+Down only opens", (t) => {
		t.expect(comboboxKeyAction("ArrowDown", open, true)).toEqual({
			type: "none",
		});
	});

	test("Up goes to the last option from the input, then back", (t) => {
		t.expect(comboboxKeyAction("ArrowUp", open)).toEqual({
			type: "move",
			index: 4,
		});
		t.expect(comboboxKeyAction("ArrowUp", { ...open, active: 2 })).toEqual({
			type: "move",
			index: 1,
		});
		t.expect(comboboxKeyAction("ArrowUp", { ...open, active: 0 })).toEqual({
			type: "move",
			index: 0,
		});
	});

	test("arrows do nothing without options", (t) => {
		t.expect(comboboxKeyAction("ArrowDown", { ...open, count: 0 })).toEqual({
			type: "none",
		});
		t.expect(comboboxKeyAction("ArrowUp", { ...open, count: 0 })).toEqual({
			type: "none",
		});
	});
});

describe("Enter picks", () => {
	test("the active option", (t) => {
		t.expect(comboboxKeyAction("Enter", { ...open, active: 3 })).toEqual({
			type: "pick",
			index: 3,
		});
	});

	test("closes without an active option", (t) => {
		t.expect(comboboxKeyAction("Enter", open)).toEqual({
			type: "dismiss",
			preventDefault: true,
		});
	});

	test("is left to the form while closed, which submits it", (t) => {
		t.expect(comboboxKeyAction("Enter", closed)).toEqual({ type: "none" });
	});
});

describe("Escape and Tab close", () => {
	test("Escape closes an open list", (t) => {
		t.expect(comboboxKeyAction("Escape", { ...open, active: 1 })).toEqual({
			type: "dismiss",
			preventDefault: true,
		});
		t.expect(comboboxKeyAction("Escape", closed)).toEqual({ type: "none" });
	});

	test("Tab closes the list and lets focus move on", (t) => {
		for (const active of [-1, 0, 2, 4]) {
			t.expect(comboboxKeyAction("Tab", { ...open, active })).toEqual({
				type: "dismiss",
				preventDefault: false,
			});
		}
	});

	test("Tab never steps through the options", (t) => {
		t.expect(comboboxKeyAction("Tab", { ...open, active: 1 })).not.toEqual(
			t.expect.objectContaining({ type: "move" }),
		);
	});

	test("Tab is left alone while closed", (t) => {
		t.expect(comboboxKeyAction("Tab", closed)).toEqual({ type: "none" });
	});
});
