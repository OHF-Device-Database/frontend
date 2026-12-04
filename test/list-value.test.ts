import { describe, test } from "vitest";

import {
	addToList,
	hasDuplicates,
	moveItem,
	parseList,
	removeFromList,
	serializeList,
} from "../src/utilities/list-value";

describe("list values", () => {
	test("travel as comma-joined ids in order", (t) => {
		t.expect(parseList("entertainment,speaker")).toEqual([
			"entertainment",
			"speaker",
		]);
		t.expect(parseList(" bulb , ,metering ")).toEqual(["bulb", "metering"]);
		t.expect(parseList("")).toEqual([]);
		t.expect(serializeList(["bulb", "metering"])).toBe("bulb,metering");
	});

	test("add an item once, at the end", (t) => {
		t.expect(addToList(["bulb"], "metering")).toEqual(["bulb", "metering"]);
		t.expect(addToList(["bulb", "metering"], "bulb")).toEqual([
			"bulb",
			"metering",
		]);
	});

	test("remove an item, never the last one", (t) => {
		t.expect(removeFromList(["bulb", "metering"], "bulb")).toEqual([
			"metering",
		]);
		t.expect(removeFromList(["bulb"], "bulb")).toEqual(["bulb"]);
		t.expect(removeFromList(["bulb", "metering"], "gone")).toEqual([
			"bulb",
			"metering",
		]);
	});

	test("move an item to a position, the others keep their order", (t) => {
		t.expect(moveItem(["a", "b", "c", "d"], "c", 0)).toEqual([
			"c",
			"a",
			"b",
			"d",
		]);
		t.expect(moveItem(["a", "b", "c", "d"], "a", 2)).toEqual([
			"b",
			"c",
			"a",
			"d",
		]);
		t.expect(moveItem(["a", "b", "c"], "b", 2)).toEqual(["a", "c", "b"]);
		t.expect(moveItem(["a", "b"], "a", 0)).toEqual(["a", "b"]);
	});

	test("clamp the position and ignore unknown items", (t) => {
		t.expect(moveItem(["a", "b", "c"], "a", 9)).toEqual(["b", "c", "a"]);
		t.expect(moveItem(["a", "b", "c"], "c", -3)).toEqual(["c", "a", "b"]);
		t.expect(moveItem(["a", "b"], "gone", 0)).toEqual(["a", "b"]);
	});

	test("a reordered list is a different value", (t) => {
		const original = serializeList(["entertainment", "speaker"]);
		t.expect(
			serializeList(moveItem(parseList(original), "speaker", 0)),
		).not.toBe(original);
		t.expect(
			serializeList(moveItem(parseList(original), "entertainment", 0)),
		).toBe(original);
	});

	test("spot an item given twice", (t) => {
		t.expect(hasDuplicates(["a", "b"])).toBe(false);
		t.expect(hasDuplicates(["a", "b", "a"])).toBe(true);
	});
});
