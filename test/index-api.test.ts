import { afterEach, beforeEach, describe, test, vi } from "vitest";

import {
	entityName,
	getAllIndexCategories,
	getIndexBrands,
	getIndexDevice,
	getIndexDimensions,
	getIndexTraits,
	parseLink,
	traitItems,
	traitResource,
	traitValue,
} from "../src/io/index-api";
import {
	byLanguage,
	fallbackLanguages,
	translationFor,
} from "../src/io/language";
import {
	getDeviceEditFields,
	getIndexDeviceOrNothing,
} from "../src/io/proposal";
import { localized } from "../src/utilities/localized";
import { indexFetch, requested } from "./fixtures/index/fetch";

vi.mock("astro:env/server", () => ({
	API_AUTHORITY: "https://index.example",
}));

// in the recorded index, see test/fixtures/index
const HUE_BRIDGE_PRO = "58218caf-73c2-4f61-bce3-2bdfc329bbe8";
const SIGNIFY = "edff7924-c276-558f-b9b3-b287d677999d";
const DEEBOT = "61860912-0a51-4a77-8265-ffcee4570e19";

let fetch: ReturnType<typeof indexFetch>;
beforeEach(() => {
	fetch = indexFetch();
	vi.stubGlobal("fetch", fetch);
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe("index client", () => {
	test("reads a device with its linked entities embedded", async (t) => {
		const device = await getIndexDevice(HUE_BRIDGE_PRO);
		t.expect(traitValue(device?.body.traits["v1-name"])).toBe(
			"Hue Bridge (BSB003)",
		);
		const brand = traitValue(device?.body.traits["v1-brand"]);
		t.expect(brand).toMatchObject({ id: SIGNIFY, kind: "entity-brand" });
		t.expect(entityName(brand as { id: string })).toBe("Signify");
		t.expect(device?.caching["cache-control"]?.maxAge).toBe(1800);
	});

	test("answers undefined for an unknown device", async (t) => {
		t.expect(await getIndexDevice("nope")).toBeUndefined();
	});

	test("reads the asked trait definitions in order", async (t) => {
		const traits = await getIndexTraits("device", [
			"v1-name",
			"v1-brand",
			"v1-nothing",
			"v1-local-operation",
		]);
		t.expect(traits.map(({ id }) => id)).toEqual([
			"v1-name",
			"v1-brand",
			"v1-local-operation",
		]);
	});

	test("pages listings like the api", async (t) => {
		const first = await getIndexBrands({ size: 10 });
		t.expect(first.items).toHaveLength(10);
		t.expect(first.total).toBe(1325);
		t.expect(first.pages).toBe(133);
		t.expect(
			(await getIndexBrands({ term: "sign" })).items.map(entityName),
		).toContain("Signify");
	});

	test("reads every page of a listing", async (t) => {
		const categories = await getAllIndexCategories();
		t.expect(categories).toHaveLength(7);
		t.expect(
			requested(fetch).map(({ pathname, search }) => pathname + search),
		).toEqual([
			"/api/unstable/index/entities/categories?size=50",
			"/api/unstable/index/entities/categories?size=50&page=1",
		]);
	});

	test("counts devices per option of a dimension", async (t) => {
		const { dimensions } = await getIndexDimensions("device");
		const brand = dimensions["v1-brand"];
		t.expect(
			brand?.kind === "options" &&
				brand.options.find(({ link }) => link === `entity:brand:${SIGNIFY}`)
					?.count,
		).toBe(1201);
		t.expect(dimensions["v1-name"]).toEqual({ kind: "presence", count: 21129 });
	});
});

describe("parseLink", () => {
	test("reads the kind and id of an entity link", (t) => {
		t.expect(parseLink(`entity:brand:${SIGNIFY}`)).toEqual({
			kind: "brand",
			id: SIGNIFY,
		});
		t.expect(parseLink("entity:category:smart-home-hub")).toEqual({
			kind: "category",
			id: "smart-home-hub",
		});
	});

	test("is undefined for anything else", (t) => {
		t.expect(parseLink("trait:device:v1-brightness")).toBeUndefined();
		t.expect(parseLink("entity:brand:")).toBeUndefined();
		t.expect(parseLink("lighting")).toBeUndefined();
	});
});

describe("traitResource", () => {
	const picker = (items: { link?: string; value?: string }[]) => ({
		type: "picker",
		options: { items, total: items.length },
	});

	test("reads the entity a picker links from its options", (t) => {
		t.expect(traitResource(picker([{ link: `entity:brand:${SIGNIFY}` }]))).toBe(
			"entity-brand",
		);
		t.expect(
			traitResource(picker([{ link: "entity:category:lighting" }])),
		).toBe("entity-category");
	});

	test("is none for options with values", (t) => {
		t.expect(traitResource(picker([{ value: "zigbee" }]))).toBe("none");
	});

	test("is undefined without options or for other types", (t) => {
		t.expect(traitResource(picker([]))).toBeUndefined();
		t.expect(traitResource({ type: "picker" })).toBeUndefined();
		t.expect(traitResource(picker([{ link: "nothing" }]))).toBeUndefined();
		t.expect(
			traitResource({ ...picker([{ value: "x" }]), type: "text" }),
		).toBeUndefined();
	});

	test("reads the recorded definitions", async (t) => {
		const traits = await getIndexTraits("device", [
			"v1-brand",
			"v1-categories",
			"v1-connectivity",
			"v1-name",
		]);
		t.expect(traits.map(traitResource)).toEqual([
			"entity-brand",
			"entity-category",
			"none",
			undefined,
		]);
	});
});

describe("traitItems", () => {
	test("lists the items of a list value", (t) => {
		t.expect(traitItems({ items: ["zigbee", "thread"], total: 2 })).toEqual([
			"zigbee",
			"thread",
		]);
	});

	test("is empty for anything else", (t) => {
		t.expect(traitItems(["zigbee"])).toEqual([]);
		t.expect(traitItems({ items: "zigbee" })).toEqual([]);
		t.expect(traitItems(null)).toEqual([]);
		t.expect(traitItems(undefined)).toEqual([]);
	});
});

describe("getDeviceEditFields", () => {
	const fieldsOf = async (id: string) =>
		getDeviceEditFields((await getIndexDeviceOrNothing(id))!);

	test("reads the editable traits from the index", async (t) => {
		t.expect(await fieldsOf(HUE_BRIDGE_PRO)).toEqual([
			{ id: "v1-brand", value: SIGNIFY, label: "Signify" },
			{ id: "v1-categories", value: "lighting", label: "Lighting" },
			{ id: "v1-name", value: "Hue Bridge (BSB003)" },
			{ id: "v1-local-operation", value: "true" },
		]);
	});

	test("reads every category in order, the main one first", async (t) => {
		const fields = await fieldsOf("58eb2152-f75a-40c8-9ea0-f8591c97f20e");
		t.expect(fields.find(({ id }) => id === "v1-categories")).toEqual({
			id: "v1-categories",
			value: "entertainment,speaker",
			label: "Entertainment, Speaker",
		});
	});

	test("reads a device that needs the cloud", async (t) => {
		const fields = await fieldsOf(DEEBOT);
		t.expect(fields.find(({ id }) => id === "v1-local-operation")).toEqual({
			id: "v1-local-operation",
			value: "false",
		});
	});

	test("gives up on the index when asked to", async (t) => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		t.expect(
			await getIndexDeviceOrNothing(HUE_BRIDGE_PRO, AbortSignal.abort()),
		).toBeUndefined();
		vi.restoreAllMocks();
	});

	test("leaves local operation empty when the device has no value", async (t) => {
		const fields = getDeviceEditFields({
			...(await getIndexDeviceOrNothing(HUE_BRIDGE_PRO))!,
			traits: {},
		});
		t.expect(fields.find(({ id }) => id === "v1-local-operation")).toEqual({
			id: "v1-local-operation",
			value: "",
		});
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
