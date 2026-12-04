import { describe, test } from "vitest";

import { saveEditDraft, takeEditDraft } from "../src/utilities/edit-draft";

const memory = () => {
	const items = new Map<string, string>();
	return {
		items,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key),
	};
};

describe("edit drafts", () => {
	test("come back once for the same device, then are gone", (t) => {
		const storage = memory();
		const draft = {
			values: { "v1-name": "Chromecast with Google TV" },
			sources: { "v1-name": "on the box" },
		};
		saveEditDraft(storage, "device-a", draft);
		t.expect(takeEditDraft(storage, "device-b")).toBeUndefined();
		t.expect(takeEditDraft(storage, "device-a")).toEqual(draft);
		t.expect(takeEditDraft(storage, "device-a")).toBeUndefined();
		t.expect(storage.items.size).toBe(0);
	});

	test("ignore anything that isn't a draft", (t) => {
		const storage = memory();
		storage.setItem("device-database.edit-draft.device-a", "not json");
		t.expect(takeEditDraft(storage, "device-a")).toBeUndefined();
		storage.setItem(
			"device-database.edit-draft.device-a",
			JSON.stringify({ values: { a: "x", b: 3 }, sources: null }),
		);
		t.expect(takeEditDraft(storage, "device-a")).toEqual({
			values: { a: "x" },
			sources: {},
		});
	});

	test("don't break signing in when storage refuses", (t) => {
		const full = {
			setItem: () => {
				throw new Error("quota");
			},
		};
		t.expect(() =>
			saveEditDraft(full, "device-a", { values: {}, sources: {} }),
		).not.toThrow();
	});
});
