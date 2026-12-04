import { z } from "astro/zod";

import {
	entityName,
	getAllIndexCategories,
	getIndexBrand,
	getIndexBrands,
	getIndexDimensions,
	getIndexTraits,
	traitResource,
} from "./index-api";
import { byLanguage } from "./language";
import mock from "./mock/declarations.json";
import type { IndexTraitDefinition } from "./index-api";

/** translations keyed by locale, `en` is always present */
export const IoDeclarationLocalized = z
	.object({ en: z.string() })
	.catchall(z.string());

const IoDeclarationBase = {
	id: z.string().min(1),
	label: IoDeclarationLocalized,
	hint: z.optional(IoDeclarationLocalized),
	/** example value shown in an empty field */
	placeholder: z.optional(IoDeclarationLocalized),
	description: z.optional(IoDeclarationLocalized),
	/**
	 * text a contributor has to agree to before a change to this field is
	 * submitted, e.g. the image licence
	 */
	acknowledgement: z.optional(IoDeclarationLocalized),
};

const IoDeclarationTextPatternBase = {
	multiline: z.boolean(),
	length: z.optional(
		z
			.object({
				min: z.optional(z.int().nonnegative()),
				max: z.optional(z.int().positive()),
			})
			.refine(
				({ min, max }) =>
					typeof min === "undefined" ||
					typeof max === "undefined" ||
					min <= max,
				{ message: "length.min exceeds length.max" },
			),
	),
};

/** single character class, applied character by character */
const IoDeclarationCharacterClass = z.string().refine(
	(source) => {
		try {
			new RegExp(source, "u");
			return true;
		} catch {
			return false;
		}
	},
	{ message: "invalid regex" },
);

export const IoDeclarationTextPattern = z.discriminatedUnion("kind", [
	z.object({
		...IoDeclarationTextPatternBase,
		kind: z.literal("letter"),
		regex: IoDeclarationCharacterClass,
	}),
	z.object({
		...IoDeclarationTextPatternBase,
		kind: z.literal("ean"),
	}),
]);

export const IoDeclarationText = z.object({
	...IoDeclarationBase,
	type: z.literal("text"),
	pattern: IoDeclarationTextPattern,
});

export const IoDeclarationToggle = z.object({
	...IoDeclarationBase,
	type: z.literal("toggle"),
});

export const IoDeclarationPickerOption = z.object({
	id: z.string().min(1),
	title: IoDeclarationLocalized,
	subtitle: z.optional(IoDeclarationLocalized),
	/** name out of the icon set, unknown names fall back to a generic icon */
	icon: z.optional(z.string()),
});

export const IoDeclarationPickerResource = z.enum(["brand", "category"]);

export const IoDeclarationPicker = z.discriminatedUnion("resource", [
	z.object({
		...IoDeclarationBase,
		type: z.literal("picker"),
		resource: z.literal("none"),
		options: z
			.array(IoDeclarationPickerOption)
			.min(1)
			.refine(
				(options) =>
					new Set(options.map(({ id }) => id)).size === options.length,
				{ message: "duplicate option id" },
			),
	}),
	z.object({
		...IoDeclarationBase,
		type: z.literal("picker"),
		resource: IoDeclarationPickerResource,
		/** a list in order, the first is the main one (`pattern.multiple`) */
		multiple: z.optional(z.boolean()),
	}),
]);

export const IoDeclarationPhotosSlot = z.discriminatedUnion("constrained", [
	z.object({
		constrained: z.literal(true),
		categories: z.array(z.string()).min(1),
	}),
	z.object({ constrained: z.literal(false) }),
]);

export const IoDeclarationPhotos = z
	.object({
		...IoDeclarationBase,
		type: z.literal("photos"),
		// every photo gets a category, so there has to be one to pick
		categories: z
			.record(
				z.string(),
				z.object({
					label: IoDeclarationLocalized,
					description: z.optional(IoDeclarationLocalized),
				}),
			)
			.refine((categories) => Object.keys(categories).length > 0, {
				message: "no categories",
			}),
		pattern: z.object({
			slots: z.array(IoDeclarationPhotosSlot).min(1),
			/** accepted media types, any image when missing */
			types: z.optional(z.array(z.string().regex(/^image\/[\w.+-]+$/)).min(1)),
			/** largest accepted file, per photo */
			maxBytes: z.optional(z.int().positive()),
		}),
	})
	.superRefine(({ categories, pattern }, ctx) => {
		for (const [index, slot] of pattern.slots.entries()) {
			if (!slot.constrained) {
				continue;
			}
			for (const category of slot.categories) {
				if (!(category in categories)) {
					ctx.addIssue({
						code: "custom",
						path: ["pattern", "slots", index, "categories"],
						message: `unknown category <${category}>`,
					});
				}
			}
		}
	});

export const IoDeclaration = z.discriminatedUnion("type", [
	IoDeclarationText,
	IoDeclarationToggle,
	IoDeclarationPicker,
	IoDeclarationPhotos,
]);
export type IoDeclaration = z.infer<typeof IoDeclaration>;

/**
 * the declarations this client can render: unsupported or invalid ones
 * (e.g. a newer `type`) and repeated ids are skipped with a warning, so the
 * server can add declarations before the client supports them
 */
export const IoDeclarations = z.array(z.unknown()).transform((entries) => {
	const ids = new Set<string>();

	return entries.flatMap((entry, index) => {
		const result = IoDeclaration.safeParse(entry);
		if (!result.success) {
			console.warn(
				`skipping declaration at ${index}\n${z.prettifyError(result.error)}`,
			);
			return [];
		}
		if (ids.has(result.data.id)) {
			console.warn(`skipping repeated declaration <${result.data.id}>`);
			return [];
		}
		ids.add(result.data.id);

		return [result.data];
	});
});

/** the device traits the edit mode offers, in this order */
export const EDITABLE_TRAITS = [
	"v1-brand",
	"v1-categories",
	"v1-name",
	"v1-local-operation",
] as const;

// any character but control characters, for text traits without a pattern of their own
const ANY_CHARACTER = "[^\\p{C}]";

const RESOURCES: Record<string, z.infer<typeof IoDeclarationPickerResource>> = {
	"entity-brand": "brand",
	"entity-category": "category",
};

type Translation = IndexTraitDefinition["translations"][string];

const localizedOf = (
	definition: IndexTraitDefinition,
	pick: (translation: Translation) => string | undefined,
) =>
	byLanguage(
		Object.fromEntries(
			Object.entries(definition.translations).map(([language, value]) => [
				language,
				pick(value),
			]),
		),
	);

/**
 * a trait definition as the declaration the edit fields render, `undefined`
 * when it has no data-language label. unsupported types come out as they are
 * and are skipped by {@link IoDeclarations}
 */
export const declarationOf = (definition: IndexTraitDefinition): unknown => {
	const label = localizedOf(definition, ({ label }) => label);
	const base = {
		id: definition.id,
		label: label ?? { en: definition.id },
		placeholder: localizedOf(definition, ({ placeholder }) => placeholder),
		description: localizedOf(definition, ({ description }) => description),
	};
	const pattern = definition.pattern ?? {};

	switch (definition.type) {
		case "text":
			return {
				...base,
				type: "text",
				pattern:
					pattern["kind"] === "ean"
						? { multiline: false, ...pattern }
						: {
								multiline: false,
								kind: "letter",
								regex: ANY_CHARACTER,
								...pattern,
							},
			};
		case "toggle":
			return { ...base, type: "toggle" };
		case "picker": {
			if (traitResource(definition) === "none") {
				return {
					...base,
					type: "picker",
					resource: "none",
					options: (definition.options ?? []).map(({ id, icon }) => ({
						id,
						title:
							localizedOf(definition, (t) => t.options?.[id]?.title) ??
							({ en: id } as const),
						subtitle: localizedOf(definition, (t) => t.options?.[id]?.subtitle),
						icon,
					})),
				};
			}
			const resource = RESOURCES[traitResource(definition) ?? ""];
			if (typeof resource === "undefined") {
				return definition;
			}
			return definition.pattern?.["multiple"] === true
				? { ...base, type: "picker", resource, multiple: true }
				: { ...base, type: "picker", resource };
		}
		default:
			return definition;
	}
};

const withoutUndefined = (value: unknown): unknown =>
	JSON.parse(JSON.stringify(value));

/** the editable device traits as declarations, from their definitions in the index */
export const getDeclarations = async () => {
	try {
		const { traits } = await getIndexTraits("device");
		const editable = EDITABLE_TRAITS.flatMap((id) =>
			traits.filter((trait) => trait.id === id),
		);

		return {
			declarations: IoDeclarations.parse(
				editable.map((definition) =>
					withoutUndefined(declarationOf(definition)),
				),
			),
		};
	} catch (error) {
		// the device page renders without edit fields rather than failing
		if (import.meta.env.SSR) {
			console.error(error);
			return { declarations: [] };
		}
		throw error;
	}
};

/** every field type at once, for the edit playground */
export const getExampleDeclarations = () =>
	Promise.resolve({ declarations: IoDeclarations.parse(mock) });

export type IoResourceOption = { id: string; name: string; count: number };

const DIMENSION_BY_RESOURCE = {
	brand: "v1-brand",
	category: "v1-categories",
} as const;

type Counts = Record<string, { count: number }>;
type Resource = z.infer<typeof IoDeclarationPickerResource>;

// devices per brand or category, a nicety: the options work without them
const loadCounts = (resource: Resource): Promise<Counts> => {
	const trait = DIMENSION_BY_RESOURCE[resource];
	return getIndexDimensions("device", { select: [trait] })
		.then(({ dimensions }): Counts => {
			const dimension = dimensions[trait];
			return dimension?.kind === "options" ? dimension.options : {};
		})
		.catch((): Counts => ({}));
};

const byName = (a: IoResourceOption, b: IoResourceOption) =>
	a.name.localeCompare(b.name);

// top-level categories, each followed by its children
const loadCategoryOptions = async (): Promise<IoResourceOption[]> => {
	const [entities, counts] = await Promise.all([
		getAllIndexCategories(),
		loadCounts("category"),
	]);

	const option = (entity: (typeof entities)[number]): IoResourceOption => ({
		id: entity.id,
		name: entityName(entity),
		count: counts[entity.id]?.count ?? 0,
	});
	const parentOf = (entity: (typeof entities)[number]) => {
		const parent = entity.traits["v1-parent"];
		return typeof parent !== "undefined" &&
			"value" in parent &&
			typeof parent.value === "object" &&
			parent.value !== null &&
			"id" in parent.value
			? String(parent.value.id)
			: undefined;
	};
	// a parent that isn't listed makes its children top level
	const ids = new Set(entities.map(({ id }) => id));
	const children = Map.groupBy(entities, (entity) => {
		const parent = parentOf(entity);
		return typeof parent !== "undefined" && ids.has(parent) ? parent : "";
	});
	const seen = new Set<string>();
	const tree = (parent: string): IoResourceOption[] =>
		(children.get(parent) ?? [])
			.filter(({ id }) => !seen.has(id) && seen.add(id))
			.map(option)
			.toSorted(byName)
			.flatMap((item) => [item, ...tree(item.id)]);

	return tree("");
};

/** how long the server reuses a list, a submit asks for one several times */
const SERVER_TTL_MS = 5 * 60 * 1000;

// the browser keeps one value per key for the page's lifetime
const cache = new Map<string, { value: Promise<unknown>; at: number }>();
const cached = <T>(key: string, load: () => Promise<T>): Promise<T> => {
	const hit = cache.get(key);
	if (
		typeof hit !== "undefined" &&
		(!import.meta.env.SSR || Date.now() - hit.at < SERVER_TTL_MS)
	) {
		return hit.value as Promise<T>;
	}

	const value = load().catch((error: unknown) => {
		cache.delete(key);
		throw error;
	});
	cache.set(key, { value, at: Date.now() });
	return value;
};

/**
 * every category at once, the picker filters as you type. brands are too
 * many for that, they're searched with {@link searchResourceOptions}
 */
export const getCategoryOptions = (): Promise<IoResourceOption[]> =>
	cached("category", loadCategoryOptions);

export type IoResourcePage = { options: IoResourceOption[]; total: number };

// words starting with the term first, the index only filters
const startsFirst = (term: string) => {
	const lower = term.trim().toLowerCase();
	const starts = ({ name }: IoResourceOption) =>
		name.toLowerCase().startsWith(lower)
			? 2
			: name
						.toLowerCase()
						.split(/[^\p{L}\p{N}]+/u)
						.some((word) => lower !== "" && word.startsWith(lower))
				? 1
				: 0;
	return (a: IoResourceOption, b: IoResourceOption) =>
		starts(b) - starts(a) || b.count - a.count || byName(a, b);
};

/**
 * brands whose name contains `term`, searched in the index, at most `size`.
 * `total` counts every match
 */
export const searchBrandOptions = async (
	term: string,
	size: number,
	signal?: AbortSignal,
): Promise<IoResourcePage> => {
	const trimmed = term.trim();
	const [page, counts] = await Promise.all([
		getIndexBrands(
			{
				...(trimmed === "" ? {} : { term: trimmed }),
				select: ["v1-name"],
				size,
			},
			signal,
		),
		cached("counts:brand", () => loadCounts("brand")),
	]);

	return {
		options: page.items
			.map((entity) => ({
				id: entity.id,
				name: entityName(entity),
				count: counts[entity.id]?.count ?? 0,
			}))
			.toSorted(startsFirst(trimmed)),
		total: page.total,
	};
};

class MissingResource extends Error {}

/** the name of a brand or category, `undefined` when there's no such one */
export const getResourceName = (
	resource: Resource,
	id: string,
): Promise<string | undefined> =>
	resource === "brand"
		? cached(`brand:${id}`, async () => {
				const brand = await getIndexBrand(id);
				if (typeof brand === "undefined") {
					// only brands that exist are kept, made-up ids don't fill the cache
					throw new MissingResource();
				}
				return entityName(brand.body);
			}).catch((error: unknown) => {
				if (error instanceof MissingResource) {
					return undefined;
				}
				throw error;
			})
		: getCategoryOptions().then(
				(options) => options.find((option) => option.id === id)?.name,
			);
