import { describe, test, vi } from "vitest";

import { Unknown } from "../src/types/unknown";
import { deviceLocalState } from "../src/utilities/local-operation";

vi.mock("astro:env/server", () => ({
	API_AUTHORITY: "https://example.com",
	INDEX_API_MOCK: true,
}));

const operation = (value: boolean) => ({
	traits: {
		"v1-local-operation": {
			value,
			source: { kind: "inferred" },
			revision: "r",
		},
	},
});

describe("deviceLocalState", () => {
	test("reads v1-local-operation over the reported connectivity", (t) => {
		t.expect(deviceLocalState(operation(true), "online")).toBe("offline");
		t.expect(deviceLocalState(operation(false), "offline")).toBe("online");
	});

	test("is unknown for an indexed device without a value", (t) => {
		t.expect(deviceLocalState({ traits: {} }, "offline")).toBe(Unknown);
	});

	test("falls back to the connectivity when the index doesn't know the device", (t) => {
		t.expect(deviceLocalState(undefined, "offline")).toBe("offline");
		t.expect(deviceLocalState(undefined, Unknown)).toBe(Unknown);
	});
});
