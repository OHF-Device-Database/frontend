import { describe, test } from "vitest";

import { fieldValue } from "../src/utilities/field-value";

describe("fieldValue", () => {
	test("drops the spaces around text, so they're no change", (t) => {
		t.expect(fieldValue({ type: "text" }, "  Hue Bridge  ")).toBe("Hue Bridge");
		t.expect(fieldValue({ type: "text" }, "   ")).toBe("");
	});

	test("leaves other values as they are", (t) => {
		t.expect(fieldValue({ type: "picker" }, " a,b ")).toBe(" a,b ");
		t.expect(fieldValue(undefined, " x ")).toBe(" x ");
	});
});
