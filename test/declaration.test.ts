import { afterEach, beforeEach, describe, test, vi } from "vitest";

import {
	declarationOf,
	getCategoryOptions,
	getDeclarations,
	getExampleDeclarations,
	getResourceName,
	IoDeclarations,
	searchBrandOptions,
} from "../src/io/declaration";
import { Declaration } from "../src/types/declaration";
import { localized } from "../src/utilities/localized";
import { indexFetch } from "./fixtures/index/fetch";

vi.mock("astro:env/server", () => ({
	API_AUTHORITY: "https://index.example",
}));

// in the recorded index, see test/fixtures/index
const SIGNIFY = "edff7924-c276-558f-b9b3-b287d677999d";

beforeEach(() => {
	vi.stubGlobal("fetch", indexFetch());
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

const NAME = {
	id: "name",
	type: "text",
	label: { en: "Name" },
	pattern: {
		multiline: false,
		length: { min: 3, max: 64 },
		kind: "letter",
		regex: "[\\p{L}\\p{N}]",
	},
};

describe("getDeclarations", () => {
	test("come from the editable trait definitions, in order", async (t) => {
		const { declarations } = await getDeclarations();
		t.expect(
			declarations.map((declaration) => [
				declaration.id,
				declaration.type,
				declaration.type === "picker" ? declaration.resource : undefined,
			]),
		).toEqual([
			["v1-brand", "picker", "brand"],
			["v1-categories", "picker", "category"],
			["v1-name", "text", undefined],
			["v1-local-operation", "toggle", undefined],
		]);
	});
	test("mark the categories as a list in order", async (t) => {
		const { declarations } = await getDeclarations();
		const categories = declarations.find(({ id }) => id === "v1-categories");
		const brand = declarations.find(({ id }) => id === "v1-brand");
		t.expect(categories).toMatchObject({ multiple: true });
		t.expect(brand).not.toHaveProperty("multiple");
	});

	test("keeps the definition's text pattern", async (t) => {
		const { declarations } = await getDeclarations();
		const name = declarations.find(({ id }) => id === "v1-name");
		t.expect(name?.type === "text" && name.pattern).toEqual({
			multiline: false,
			length: { min: 3, max: 64 },
			kind: "letter",
			regex: "[^\\p{C}]",
		});
	});

	test("labels local operation from its trait definition", async (t) => {
		const { declarations } = await getDeclarations();
		const operation = declarations.find(
			({ id }) => id === "v1-local-operation",
		);
		t.expect(operation?.type).toBe("toggle");
		t.expect(operation?.label.en).toBe("Local operation");
	});
});

describe("declarationOf", () => {
	const definition = {
		id: "v1-width-mm",
		url: "https://example.com/traits/device/v1-width-mm",
		entity: "device" as const,
		type: "text",
		translations: {
			en: { label: "Width", revision: "r" },
			de: { label: "Breite", revision: "r" },
		},
		revision: "r",
	};

	test("keeps every language of the definition", (t) => {
		const declaration = Declaration.parse(declarationOf(definition));
		t.expect(declaration.label).toEqual({ en: "Width", de: "Breite" });
	});

	test("takes the placeholder of a text trait", (t) => {
		const declaration = Declaration.parse(
			declarationOf({
				...definition,
				type: "text",
				translations: {
					en: {
						label: "Product page",
						placeholder: "https://example.com/product",
						revision: "r",
					},
				},
			}),
		);
		t.expect(declaration.placeholder).toEqual({
			en: "https://example.com/product",
		});
	});

	test("leaves unsupported types for the parser to skip", (t) => {
		t.expect(
			IoDeclarations.parse([declarationOf({ ...definition, type: "range" })]),
		).toEqual([]);
	});
});

describe("searchBrandOptions", () => {
	test("searches the brand options by term, with their devices counted", async (t) => {
		const { options, total } = await searchBrandOptions("sign", 20);
		t.expect(total).toBe(5);
		t.expect(options[0]).toEqual({
			id: SIGNIFY,
			name: "Signify",
			count: 1201,
		});
	});

	test("puts names starting with the term first, then the most devices", async (t) => {
		const { options } = await searchBrandOptions("sign", 20);
		t.expect(options.map(({ name, count }) => [name, count])).toEqual([
			["Signify", 1201],
			["DIRECTSIGNS", 3],
			["Sigma Designs (Former Zensys)", 2],
			["Audio Design Experts", 1],
			["Insignia", 1],
		]);
	});

	test("lists a page of brands without a term, with the total", async (t) => {
		const { options, total } = await searchBrandOptions("", 10);
		t.expect(options).toHaveLength(10);
		t.expect(total).toBe(1325);
	});
});

describe("getResourceName", () => {
	test("names a brand by id, nothing for an unknown one", async (t) => {
		t.expect(await getResourceName("brand", SIGNIFY)).toBe("Signify");
		t.expect(await getResourceName("brand", "nobody")).toBeUndefined();
	});

	test("names a category by id", async (t) => {
		t.expect(await getResourceName("category", "smart-home-hub")).toBe(
			"Smart home hub",
		);
		t.expect(await getResourceName("category", "nothing")).toBeUndefined();
	});
});

describe("getCategoryOptions", () => {
	test("categories follow their parent", async (t) => {
		const options = await getCategoryOptions();
		t.expect(options.map(({ id }) => id)).toEqual([
			// a parent that isn't listed makes its children top level
			"device-tracker",
			"entertainment",
			"speaker",
			"lighting",
			"bulb",
			"networking",
			"smart-home-hub",
		]);
	});

	test("counts devices per category from the trait's options", async (t) => {
		const options = await getCategoryOptions();
		t.expect(options.find(({ id }) => id === "entertainment")?.count).toBe(
			2679,
		);
	});
});

describe("getExampleDeclarations", () => {
	test("mock parses into every declaration type", async (t) => {
		const { declarations } = await getExampleDeclarations();
		t.expect(new Set(declarations.map(({ type }) => type))).toEqual(
			new Set(["text", "toggle", "picker", "photos"]),
		);
	});
});

describe("Declaration", () => {
	test("narrows text patterns by kind", (t) => {
		const result = Declaration.parse(NAME);
		t.expect(result.type === "text" && result.pattern.kind).toBe("letter");
	});

	test("rejects unknown type", (t) => {
		t.expect(Declaration.safeParse({ ...NAME, type: "slider" }).success).toBe(
			false,
		);
	});

	test("requires english translations", (t) => {
		t.expect(
			Declaration.safeParse({ ...NAME, label: { de: "Name" } }).success,
		).toBe(false);
	});

	test("rejects letter pattern without regex", (t) => {
		t.expect(
			Declaration.safeParse({
				...NAME,
				pattern: { multiline: false, kind: "letter" },
			}).success,
		).toBe(false);
	});

	test("rejects regex that does not compile in unicode mode", (t) => {
		t.expect(
			Declaration.safeParse({
				...NAME,
				pattern: { ...NAME.pattern, regex: "[\\p{Nope}]" },
			}).success,
		).toBe(false);
	});

	test("rejects length with min above max", (t) => {
		t.expect(
			Declaration.safeParse({
				...NAME,
				pattern: { ...NAME.pattern, length: { min: 10, max: 3 } },
			}).success,
		).toBe(false);
	});

	test("static picker requires unique options", (t) => {
		const picker = {
			id: "local-operation",
			type: "picker",
			label: { en: "Local Operation" },
			resource: "none",
		};
		const option = { id: "local", title: { en: "Fully Local" } };

		t.expect(Declaration.safeParse(picker).success).toBe(false);
		t.expect(
			Declaration.safeParse({ ...picker, options: [option, option] }).success,
		).toBe(false);
		t.expect(
			Declaration.safeParse({ ...picker, options: [option] }).success,
		).toBe(true);
	});

	test("rejects unknown picker resource", (t) => {
		t.expect(
			Declaration.safeParse({
				id: "brand",
				type: "picker",
				label: { en: "Brand" },
				resource: "vendor",
			}).success,
		).toBe(false);
	});

	test("rejects photos without categories", (t) => {
		const result = Declaration.safeParse({
			id: "photos",
			type: "photos",
			label: { en: "Photos" },
			categories: {},
			pattern: { slots: [{ constrained: false }] },
		});
		t.expect(result.success).toBe(false);
		t.expect(result.error?.issues[0]?.message).toBe("no categories");
	});

	test("rejects photo slots referencing unknown categories", (t) => {
		const result = Declaration.safeParse({
			id: "photos",
			type: "photos",
			label: { en: "Photos" },
			categories: { packshot: { label: { en: "Packshot" } } },
			pattern: {
				slots: [
					{ constrained: true, categories: ["packshot", "unboxing"] },
					{ constrained: false },
				],
			},
		});
		t.expect(result.success).toBe(false);
		t.expect(result.error?.issues[0]?.message).toBe(
			"unknown category <unboxing>",
		);
	});
});

describe("IoDeclarations", () => {
	const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});

	test("skips unsupported declarations and keeps the rest", (t) => {
		const warn = quiet();
		const declarations = IoDeclarations.parse([
			{ ...NAME, id: "rating", type: "rating" },
			NAME,
			{
				id: "duplicate-of",
				type: "picker",
				label: { en: "Duplicate of" },
				resource: "device",
			},
		]);
		t.expect(declarations.map(({ id }) => id)).toEqual(["name"]);
		t.expect(warn).toHaveBeenCalledTimes(2);
		warn.mockRestore();
	});

	test("keeps the first of repeated ids", (t) => {
		const warn = quiet();
		const declarations = IoDeclarations.parse([
			NAME,
			{ ...NAME, label: { en: "Other" } },
		]);
		t.expect(declarations.map(({ label }) => label.en)).toEqual(["Name"]);
		t.expect(warn).toHaveBeenCalledOnce();
		warn.mockRestore();
	});

	test("still requires a list", (t) => {
		t.expect(IoDeclarations.safeParse({}).success).toBe(false);
	});
});

describe("localized", () => {
	test("picks english", (t) => {
		t.expect(localized({ en: "Name", de: "Name (de)" })).toBe("Name");
	});
});
