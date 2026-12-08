import { z } from "astro/zod";

import {
	IoError,
	ioFetch,
	IoHeaderContentRange,
	IoHeaderLink,
	IoHeadersCaching,
	searchParameters,
} from ".";

import { exactlyOne } from "../types/exactly-one";
import { pick } from "../utilities/pick";
import { DATA_LANGUAGE, dataTranslation } from "./language";

/*
 * `/api/unstable/index/*`: entities and trait definitions as indexed from the
 * data repository, shaped by the api's openapi document
 */

/** the largest page the index serves */
const MAX_PAGE_SIZE = 50;

export const IndexEntityKind = z.enum(["brand", "category", "device"]);
export type IndexEntityKind = z.infer<typeof IndexEntityKind>;

const IndexRevision = z.string();

const SnippetRef = z.object({ id: z.string(), url: z.string() });

export const IndexTraitSource = z.union([
	z.discriminatedUnion("kind", [
		z.object({ kind: z.literal("database"), value: z.string() }),
		z.object({ kind: z.literal("ha-telemetry") }),
		z.object({ kind: z.literal("inferred") }),
		z.object({ kind: z.literal("community"), url: z.optional(z.string()) }),
	]),
	// a kind added later shouldn't fail the whole entity
	z.object({ kind: z.string() }),
]);
export type IndexTraitSource = z.infer<typeof IndexTraitSource>;

/**
 * a trait's value, `type` says how to read it: `plain` as it is, `internal` an
 * embedded entity, `external` `{ value, translations }`. a list
 * (`pattern.multiple`) is `{ items, total }` of those, see {@link traitItems}
 */
export const IndexTraitValue = z.looseObject({
	type: z.optional(z.string()),
	value: z.unknown(),
	source: IndexTraitSource,
	revision: IndexRevision,
});
export type IndexTraitValue = z.infer<typeof IndexTraitValue>;

export const IndexTrait = z.union([
	IndexTraitValue,
	z.object({ translations: z.record(z.string(), IndexTraitValue) }),
]);
export type IndexTrait = z.infer<typeof IndexTrait>;

const IndexTraits = z.record(z.string(), IndexTrait);

/** an entity a trait links to, with its own traits */
export const IndexEntityEmbedded = z.looseObject({
	id: z.string(),
	url: z.string(),
	kind: z.string(),
	traits: z.optional(IndexTraits),
});
export type IndexEntityEmbedded = z.infer<typeof IndexEntityEmbedded>;

const IndexOptionTranslations = z.record(
	z.string(),
	z.looseObject({
		title: z.optional(z.string()),
		subtitle: z.optional(z.string()),
	}),
);

/**
 * an option of a picker: `link` (`entity:brand:<id>`) when it picks entities,
 * `value` when it picks from static or external options
 */
const IndexTraitOption = z.looseObject({
	link: z.optional(z.string()),
	value: z.optional(z.union([z.string(), z.number(), z.boolean()])),
	translations: z.optional(IndexOptionTranslations),
});
export type IndexTraitOption = z.infer<typeof IndexTraitOption>;

export const IndexTraitDefinition = z.looseObject({
	...SnippetRef.shape,
	entity: IndexEntityKind,
	// kept open, a type this client doesn't know is skipped where it's used
	type: z.string(),
	unit: z.optional(z.string()),
	pattern: z.optional(z.record(z.string(), z.unknown())),
	/** a picker's first options, the rest under `next` */
	options: z.optional(
		z.looseObject({
			items: z.array(IndexTraitOption),
			total: z.optional(z.number()),
			next: z.optional(z.string()),
		}),
	),
	/** keyed by language, see `./language` for the two namings */
	translations: z.record(
		z.string(),
		z.looseObject({
			label: z.optional(z.string()),
			/** example value shown in an empty field, of text and number traits */
			placeholder: z.optional(z.string()),
			description: z.optional(z.string()),
		}),
	),
	revision: IndexRevision,
});
export type IndexTraitDefinition = z.infer<typeof IndexTraitDefinition>;

/** `entity:<kind>:<id>` as `{ kind, id }`, `undefined` for anything else */
export const parseLink = (
	link: string,
): { kind: string; id: string } | undefined => {
	const groups = /^entity:(?<kind>[\w-]+):(?<id>.+)$/.exec(link)?.groups;
	return typeof groups?.["kind"] === "string" &&
		typeof groups["id"] === "string"
		? { kind: groups["kind"], id: groups["id"] }
		: undefined;
};

/**
 * what a picker picks from, read off its options: `entity-brand`,
 * `entity-category`… when they link entities, `none` when they're values;
 * `undefined` for traits that aren't pickers or have no options
 */
export const traitResource = (
	definition: Pick<IndexTraitDefinition, "type" | "options">,
): string | undefined => {
	if (definition.type !== "picker") {
		return undefined;
	}
	const first = definition.options?.items[0];
	if (typeof first === "undefined") {
		return undefined;
	}
	if (typeof first.link === "string") {
		const target = parseLink(first.link);
		return typeof target !== "undefined" ? `entity-${target.kind}` : undefined;
	}
	return "none";
};

export const IndexEntityDevice = z.object({
	...SnippetRef.shape,
	kind: z.literal("entity-device"),
	// `v1-name` and `v1-brand` are required by the spec, but some devices in the
	// data repository lack a brand, and every reader copes without them
	traits: IndexTraits,
});
export type IndexEntityDevice = z.infer<typeof IndexEntityDevice>;

export const IndexEntityBrand = z.object({
	...SnippetRef.shape,
	kind: z.literal("entity-brand"),
	traits: IndexTraits,
});
export type IndexEntityBrand = z.infer<typeof IndexEntityBrand>;

export const IndexEntityCategory = z.object({
	...SnippetRef.shape,
	kind: z.literal("entity-category"),
	traits: IndexTraits,
});
export type IndexEntityCategory = z.infer<typeof IndexEntityCategory>;

/** an option of a dimension, like a picker option with the devices counted */
const IndexDimensionOption = IndexTraitOption.extend({ count: z.number() });
export type IndexDimensionOption = z.infer<typeof IndexDimensionOption>;

export const IndexDimension = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("options"),
		options: z.array(IndexDimensionOption),
	}),
	z.object({
		kind: z.literal("bounds"),
		min: z.number(),
		max: z.number(),
		count: z.number(),
	}),
	z.object({ kind: z.literal("presence"), count: z.number() }),
]);
export const IndexDimensions = z.record(z.string(), IndexDimension);
export type IndexDimensions = z.infer<typeof IndexDimensions>;

type AnyTrait = IndexTrait;

/** a single-language value of a trait, the data language for translated ones */
export const traitValue = (
	trait: AnyTrait | undefined,
	language = DATA_LANGUAGE,
): unknown =>
	typeof trait === "undefined"
		? undefined
		: "source" in trait
			? trait.value
			: dataTranslation(trait.translations, language)?.value;

/** the items of a list value (`{ items, total }`), empty for anything else */
export const traitItems = (value: unknown): unknown[] =>
	typeof value === "object" &&
	value !== null &&
	"items" in value &&
	Array.isArray(value.items)
		? value.items
		: [];

/** the `v1-name` of an entity or of an embedded one */
export const entityName = (entity: {
	id: string;
	traits?: Record<string, AnyTrait> | undefined;
}): string => {
	const name = traitValue(entity.traits?.["v1-name"]);
	return typeof name === "string" ? name : entity.id;
};

const headersOnly = { ...IoHeadersCaching.shape };

const notFound = (error: unknown): boolean =>
	error instanceof IoError && error.status === 404;

const getOne = async <T extends z.ZodType>(
	path: string,
	schema: T,
	signal?: AbortSignal,
): Promise<{ body: z.infer<T>; caching: IoHeadersCaching } | undefined> => {
	try {
		const { body, headers } = await ioFetch(
			path,
			z.object({ body: z.unknown(), headers: z.object(headersOnly) }),
			undefined,
			"application/json",
			signal,
		);
		return {
			body: schema.parse(body),
			caching: pick(headers, ["cache-control", "last-modified"]),
		};
	} catch (error) {
		if (notFound(error)) {
			return undefined;
		}
		throw error;
	}
};

export type IndexPageQuery = {
	page?: number;
	/** 10 to 50 */
	size?: number;
	term?: string;
};

type Query = Record<string, number | string | readonly string[] | undefined>;

const defined = (query: Query) =>
	Object.fromEntries(
		Object.entries(query).filter(([, value]) => typeof value !== "undefined"),
	) as Record<string, number | string | readonly string[]>;

const getPage = async <T extends z.ZodType>(
	path: string,
	item: T,
	query: Query,
	signal?: AbortSignal,
) => {
	const { body, headers } = await ioFetch(
		path,
		z.object({
			body: z.unknown(),
			headers: z.object({
				link: exactlyOne(IoHeaderLink),
				"content-range": exactlyOne(IoHeaderContentRange("items")),
				...headersOnly,
			}),
		}),
		searchParameters(defined(query)),
		"application/json",
		signal,
	);

	return {
		items: z.array(item).parse(body) as z.infer<T>[],
		total: headers["content-range"].total,
		pages: Number(new URL(headers.link.last).searchParams.get("page") ?? 0) + 1,
		caching: pick(headers, ["cache-control", "last-modified"]),
	};
};

/** every page of a listing, for the few short lists the pickers offer */
const getAll = async <T extends z.ZodType>(
	path: string,
	item: T,
	query: Query,
): Promise<z.infer<T>[]> => {
	const first = await getPage(path, item, { ...query, size: MAX_PAGE_SIZE });
	const rest = await Promise.all(
		Array.from({ length: first.pages - 1 }, (_, index) =>
			getPage(path, item, {
				...query,
				size: MAX_PAGE_SIZE,
				page: index + 1,
			}),
		),
	);
	return [first, ...rest].flatMap(({ items }) => items);
};

/** the definitions of the given traits in their order, unknown ones left out */
export const getIndexTraits = async (
	entity: IndexEntityKind,
	traits: readonly string[],
): Promise<IndexTraitDefinition[]> => {
	const definitions = await Promise.all(
		traits.map((trait) =>
			getOne(
				`/api/unstable/index/traits/${entity}/${encodeURIComponent(trait)}`,
				IndexTraitDefinition,
			),
		),
	);
	return definitions.flatMap((definition) => definition?.body ?? []);
};

/** `undefined` when the index doesn't know the device */
export const getIndexDevice = (id: string, signal?: AbortSignal) =>
	getOne(
		`/api/unstable/index/entities/devices/${encodeURIComponent(id)}`,
		IndexEntityDevice,
		signal,
	);

export const getIndexBrand = (id: string) =>
	getOne(
		`/api/unstable/index/entities/brands/${encodeURIComponent(id)}`,
		IndexEntityBrand,
	);

export const getIndexBrands = (query: IndexPageQuery, signal?: AbortSignal) =>
	getPage(
		"/api/unstable/index/entities/brands",
		IndexEntityBrand,
		query,
		signal,
	);

export const getAllIndexCategories = () =>
	getAll("/api/unstable/index/entities/categories", IndexEntityCategory, {});

export const getIndexDimensions = async (
	entity: IndexEntityKind,
	query: { term?: string } = {},
) => {
	const { body, headers } = await ioFetch(
		"/api/unstable/index/dimensions",
		z.object({ body: IndexDimensions, headers: z.object(headersOnly) }),
		searchParameters(defined({ entity, ...query })),
		"application/json",
	);
	return {
		dimensions: body,
		caching: pick(headers, ["cache-control", "last-modified"]),
	};
};
