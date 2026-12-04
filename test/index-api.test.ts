import { describe, test, vi } from "vitest";

import {
	entityName,
	getIndexBrands,
	getIndexCategories,
	getIndexDevice,
	getIndexDimensions,
	getIndexTrait,
	getIndexTraits,
	traitResource,
	traitValue,
} from "../src/io/index-api";
import {
	byLanguage,
	fallbackLanguages,
	translationFor,
} from "../src/io/language";
import { mockIndexResponse } from "../src/io/mock/index-api";
import {
	getDeviceEditFields,
	getIndexDeviceOrNothing,
} from "../src/io/proposal";
import { localized } from "../src/utilities/localized";

vi.mock("astro:env/server", () => ({
	API_AUTHORITY: "https://example.com",
	INDEX_API_MOCK: true,
}));

const HUE_BRIDGE_PRO = "58218caf-73c2-4f61-bce3-2bdfc329bbe8";
const SIGNIFY = "edff7924-c276-558f-b9b3-b287d677999d";
const DEEBOT = "61860912-0a51-4a77-8265-ffcee4570e19";

describe("index client against the mock", () => {
	test("reads a device with its linked entities embedded", async (t) => {
		const device = await getIndexDevice(HUE_BRIDGE_PRO);
		t.expect(traitValue(device?.body.traits["v1-name"])).toBe(
			"Hue Bridge (BSB003)",
		);
		const brand = traitValue(device?.body.traits["v1-brand"]);
		t.expect(brand).toMatchObject({ id: SIGNIFY, kind: "entity-brand" });
		t.expect(entityName(brand as { id: string })).toBe("Signify");
		t.expect(device?.body.derived.integration.domain).toBe("hue");
		t.expect(device?.caching["cache-control"]?.maxAge).toBe(1800);
	});

	test("answers undefined for an unknown device", async (t) => {
		t.expect(await getIndexDevice("nope")).toBeUndefined();
	});

	test("lists trait definitions per entity", async (t) => {
		const { traits } = await getIndexTraits("device");
		t.expect(traits.map(({ id }) => id)).toEqual([
			"v1-name",
			"v1-brand",
			"v1-categories",
			"v1-local-operation",
		]);
		const parent = await getIndexTrait("category", "v1-parent");
		t.expect(parent?.body.resource).toEqual({
			type: "internal",
			id: "entity-category",
		});
		t.expect(parent && traitResource(parent.body)).toBe("entity-category");
	});

	test("reads both resource formats as one id", (t) => {
		t.expect(traitResource({ resource: "entity-brand" })).toBe("entity-brand");
		t.expect(traitResource({ resource: { type: "none" } })).toBe("none");
		t.expect(
			traitResource({ resource: { type: "external", id: "csa-vendor" } }),
		).toBe("external-csa-vendor");
		t.expect(traitResource({})).toBeUndefined();
	});

	test("pages listings like the api", async (t) => {
		const first = await getIndexBrands({ size: 5 });
		t.expect(first.items).toHaveLength(5);
		t.expect(first.pages).toBe(3);
		const last = await getIndexBrands({ size: 5, page: 2 });
		t.expect(first.total).toBe(first.items.length * 2 + last.items.length);
		t.expect(
			(await getIndexBrands({ term: "sign" })).items.map(entityName),
		).toEqual(["Signify"]);
	});

	test("filters categories by parent", async (t) => {
		const { items } = await getIndexCategories({ parent: "lighting" });
		t.expect(items.map(({ id }) => id)).toContain("bulb");
		t.expect(items.every(({ id }) => id !== "lighting")).toBe(true);
	});

	test("counts devices per brand", async (t) => {
		const { dimensions } = await getIndexDimensions("device", {
			select: ["v1-brand"],
		});
		const brand = dimensions["v1-brand"];
		t.expect(brand?.kind === "options" && brand.options[SIGNIFY]?.count).toBe(
			1269,
		);
		t.expect(Object.keys(dimensions)).toEqual(["v1-brand"]);
	});

	test("answers unknown paths with 404", (t) => {
		t.expect(
			mockIndexResponse(new URL("https://x.test/api/unstable/index/nothing"))
				.status,
		).toBe(404);
	});
});

describe("getDeviceEditFields", () => {
	test("reads the editable traits from the index", async (t) => {
		t.expect(await getDeviceEditFields(HUE_BRIDGE_PRO)).toEqual([
			{ id: "v1-brand", value: SIGNIFY, label: "Signify" },
			{ id: "v1-categories", value: "lighting", label: "Lighting" },
			{ id: "v1-name", value: "Hue Bridge (BSB003)" },
			{ id: "v1-local-operation", value: "true" },
		]);
	});

	test("reads every category in order, the main one first", async (t) => {
		const fields = await getDeviceEditFields(
			"58eb2152-f75a-40c8-9ea0-f8591c97f20e",
		);
		t.expect(fields.find(({ id }) => id === "v1-categories")).toEqual({
			id: "v1-categories",
			value: "entertainment,speaker",
			label: "Entertainment, Speaker",
		});
	});

	test("reads a device that needs the cloud", async (t) => {
		const fields = await getDeviceEditFields(DEEBOT);
		t.expect(fields.find(({ id }) => id === "v1-local-operation")).toEqual({
			id: "v1-local-operation",
			value: "false",
		});
	});

	test("gives up on the index when asked to, the page falls back", async (t) => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		t.expect(
			await getIndexDeviceOrNothing(HUE_BRIDGE_PRO, AbortSignal.abort()),
		).toBeUndefined();
		vi.restoreAllMocks();
	});

	test("leaves local operation empty when the device has no value", async (t) => {
		const fields = await getDeviceEditFields(HUE_BRIDGE_PRO, undefined, {
			device: {
				...(await getIndexDeviceOrNothing(HUE_BRIDGE_PRO))!,
				traits: {},
			},
		});
		t.expect(fields.find(({ id }) => id === "v1-local-operation")).toEqual({
			id: "v1-local-operation",
			value: "",
		});
	});

	test("falls back to the page's facts for a device the index doesn't know", async (t) => {
		t.expect(
			await getDeviceEditFields("not-indexed", {
				name: "Bulb",
				manufacturer: "Signify",
				category: { id: "bulb", label: "Bulb" },
			}),
		).toEqual([
			{ id: "v1-brand", value: SIGNIFY, label: "Signify" },
			{ id: "v1-categories", value: "bulb", label: "Bulb" },
			{ id: "v1-name", value: "Bulb" },
			{ id: "v1-local-operation", value: "" },
		]);
	});
});

describe("byLanguage", () => {
	test("keeps every language the data has", (t) => {
		t.expect(
			byLanguage({ en: "Name", de: "Name-de", "pt-BR": "Nome" }),
		).toEqual({ en: "Name", de: "Name-de", "pt-BR": "Nome" });
	});

	test("needs the data language", (t) => {
		t.expect(byLanguage({ de: "Name" })).toBeUndefined();
	});
});

describe("translationFor", () => {
	const name = { en: "Name", pt: "Nome", "pt-BR": "Nome (BR)", de: "Name-de" };

	test("picks the page's locale", (t) => {
		t.expect(translationFor(name, "pt-BR")).toBe("Nome (BR)");
		t.expect(translationFor(name, "de")).toBe("Name-de");
	});

	test("falls back to the bare language, then to English", (t) => {
		t.expect(translationFor(name, "pt-PT")).toBe("Nome");
		t.expect(translationFor(name, "zh-TW")).toBe("Name");
		t.expect(translationFor({ en: "Name" }, "pt-BR")).toBe("Name");
		t.expect(fallbackLanguages("pt-BR")).toEqual(["pt-BR", "pt", "en"]);
		t.expect(fallbackLanguages("en")).toEqual(["en"]);
	});

	test("localized() uses it for declaration texts", (t) => {
		t.expect(
			localized({ en: "Local operation", de: "Lokaler Betrieb" }, "de"),
		).toBe("Lokaler Betrieb");
		t.expect(
			localized({ en: "Local operation", pt: "Operação local" }, "pt-BR"),
		).toBe("Operação local");
		t.expect(localized({ en: "Local operation" }, "pt-BR")).toBe(
			"Local operation",
		);
	});
});
