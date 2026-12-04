import { z } from "astro/zod";

import {
	ioBaseUrl,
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
 * data repository, shaped by the api's openapi document. until the api is
 * deployed this site serves mocked responses (`INDEX_API_MOCK`, see
 * `src/io/mock/index-api.ts`), switching is that one setting
 */

let SERVER_INDEX_API_MOCK = true;
if (import.meta.env.SSR) {
	({ INDEX_API_MOCK: SERVER_INDEX_API_MOCK } =
		await import("astro:env/server"));
}

declare global {
	interface Window {
		/** set by `/config.js`, see `src/pages/config.js.ts` */
		__INDEX_API_MOCK__?: boolean;
	}
}

const INDEX_MOCK_ORIGIN = "http://index.mock";

const mocked = (): boolean =>
	import.meta.env.SSR
		? SERVER_INDEX_API_MOCK
		: window.__INDEX_API_MOCK__ !== false;

// the browser asks this site's mock routes, the server answers in process
const indexUrl = (path: string): URL =>
	new URL(
		path,
		!mocked()
			? ioBaseUrl()
			: import.meta.env.SSR
				? INDEX_MOCK_ORIGIN
				: window.location.origin,
	);

const indexFetcher = async (): Promise<typeof fetch> => {
	if (import.meta.env.SSR && mocked()) {
		const { mockIndexFetch } = await import("./mock/index-api");
		return mockIndexFetch;
	}
	return fetch;
};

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

const IndexRange = z.object({
	min: z.optional(z.number()),
	max: z.optional(z.number()),
});

const IndexValuePlain = z.union([
	z.boolean(),
	z.number(),
	z.string(),
	z.array(z.string()),
	z.array(SnippetRef),
	SnippetRef,
	IndexRange,
]);

const IndexTraitValueEmbedded = z.object({
	value: IndexValuePlain,
	source: IndexTraitSource,
	revision: IndexRevision,
});

const IndexTraitEmbedded = z.union([
	IndexTraitValueEmbedded,
	z.object({
		translations: z.record(z.string(), IndexTraitValueEmbedded),
	}),
]);

/** an entity or resource a trait links to, with its own traits when it's an entity */
export const IndexEntityEmbedded = z.looseObject({
	id: z.string(),
	url: z.string(),
	kind: z.string(),
	traits: z.optional(z.record(z.string(), IndexTraitEmbedded)),
});
export type IndexEntityEmbedded = z.infer<typeof IndexEntityEmbedded>;

const IndexValue = z.union([
	IndexEntityEmbedded,
	z.array(IndexEntityEmbedded),
	IndexValuePlain,
]);

export const IndexTraitValue = z.object({
	value: IndexValue,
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

export const IndexTraitDefinition = z.looseObject({
	...SnippetRef.shape,
	entity: IndexEntityKind,
	// kept open, a type this client doesn't know is skipped where it's used
	type: z.string(),
	unit: z.optional(z.string()),
	/**
	 * what a picker picks from: `{ type: "none" }` (its `options`),
	 * `{ type: "internal", id: "entity-brand" }` or `{ type: "external", id }`.
	 * older data has the plain id (`"entity-brand"`), see {@link traitResource}
	 */
	resource: z.optional(
		z.union([
			z.string(),
			z.looseObject({ type: z.string(), id: z.optional(z.string()) }),
		]),
	),
	pattern: z.optional(z.record(z.string(), z.unknown())),
	options: z.optional(
		z.array(z.object({ id: z.string(), icon: z.optional(z.string()) })),
	),
	/** keyed by language, see `./language` for the two namings */
	translations: z.record(
		z.string(),
		z.object({
			label: z.optional(z.string()),
			/** example value shown in an empty field, of text and number traits */
			placeholder: z.optional(z.string()),
			description: z.optional(z.string()),
			options: z.optional(
				z.record(
					z.string(),
					z.object({
						title: z.optional(z.string()),
						subtitle: z.optional(z.string()),
					}),
				),
			),
			revision: IndexRevision,
		}),
	),
	revision: IndexRevision,
});
export type IndexTraitDefinition = z.infer<typeof IndexTraitDefinition>;

/**
 * a picker's resource as one id: `none`, `entity-brand`…, or
 * `external-<id>`; `undefined` for traits that aren't pickers
 */
export const traitResource = (
	definition: Pick<IndexTraitDefinition, "resource">,
): string | undefined => {
	const { resource } = definition;
	// `null` isn't in the schema, but the function is exported
	if (typeof resource !== "object" || resource === null) {
		return resource ?? undefined;
	}
	switch (resource.type) {
		case "none":
			return "none";
		case "internal":
			return resource.id;
		case "external":
			return typeof resource.id === "string"
				? `external-${resource.id}`
				: undefined;
		default:
			return undefined;
	}
};

export const IndexEntityDevice = z.object({
	...SnippetRef.shape,
	kind: z.literal("entity-device"),
	// `v1-name` and `v1-brand` are required by the spec, but some devices in the
	// data repository lack a brand, and every reader copes without them
	traits: IndexTraits,
});
export type IndexEntityDevice = z.infer<typeof IndexEntityDevice>;

export const IndexEntityDeviceDetailed = IndexEntityDevice.extend({
	derived: z.object({
		integration: z.object({ domain: z.string(), name: z.string() }),
		first_encountered: z.coerce.date(),
		versions: z.object({
			software: z.array(
				z.object({
					version: z.string(),
					first_encountered: z.coerce.date(),
					active: z.number(),
				}),
			),
			hardware: z.array(
				z.object({
					version: z.string(),
					first_encountered: z.optional(z.coerce.date()),
				}),
			),
		}),
		entities: z.array(
			z.object({
				domain: z.string(),
				original_device_class: z.optional(z.string()),
			}),
		),
	}),
});
export type IndexEntityDeviceDetailed = z.infer<
	typeof IndexEntityDeviceDetailed
>;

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

export const IndexDimension = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("options"),
		options: z.record(z.string(), z.object({ count: z.number() })),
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

type AnyTrait = IndexTrait | z.infer<typeof IndexTraitEmbedded>;

/** a single-language value of a trait, the data language for translated ones */
export const traitValue = (
	trait: AnyTrait | undefined,
	language = DATA_LANGUAGE,
): unknown =>
	typeof trait === "undefined"
		? undefined
		: "translations" in trait
			? dataTranslation(trait.translations, language)?.value
			: trait.value;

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
			indexUrl(path),
			z.object({ body: z.unknown(), headers: z.object(headersOnly) }),
			undefined,
			"application/json",
			signal,
			await indexFetcher(),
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
	size?: number;
	term?: string;
	select?: readonly string[];
	trait?: readonly string[];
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
		indexUrl(path),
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
		await indexFetcher(),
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
	size = 200,
): Promise<z.infer<T>[]> => {
	const first = await getPage(path, item, { ...query, size });
	const rest = await Promise.all(
		Array.from({ length: first.pages - 1 }, (_, index) =>
			getPage(path, item, { ...query, size, page: index + 1 }),
		),
	);
	return [first, ...rest].flatMap(({ items }) => items);
};

export const getIndexTraits = async (entity?: IndexEntityKind) => {
	const { body, headers } = await ioFetch(
		indexUrl("/api/unstable/index/traits"),
		z.object({
			body: z.array(IndexTraitDefinition),
			headers: z.object(headersOnly),
		}),
		searchParameters(typeof entity !== "undefined" ? { entity } : {}),
		"application/json",
		undefined,
		await indexFetcher(),
	);
	return {
		traits: body,
		caching: pick(headers, ["cache-control", "last-modified"]),
	};
};

export const getIndexTrait = (entity: IndexEntityKind, trait: string) =>
	getOne(
		`/api/unstable/index/traits/${entity}/${encodeURIComponent(trait)}`,
		IndexTraitDefinition,
	);

/** `undefined` when the index doesn't know the device */
export const getIndexDevice = (id: string, signal?: AbortSignal) =>
	getOne(
		`/api/unstable/index/entities/devices/${encodeURIComponent(id)}`,
		IndexEntityDeviceDetailed,
		signal,
	);

export const getIndexDevices = (query: IndexPageQuery, signal?: AbortSignal) =>
	getPage(
		"/api/unstable/index/entities/devices",
		IndexEntityDevice,
		query,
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

export const getIndexCategory = (id: string) =>
	getOne(
		`/api/unstable/index/entities/categories/${encodeURIComponent(id)}`,
		IndexEntityCategory,
	);

export const getIndexCategories = (
	query: IndexPageQuery & { parent?: string },
	signal?: AbortSignal,
) =>
	getPage(
		"/api/unstable/index/entities/categories",
		IndexEntityCategory,
		query,
		signal,
	);

export const getAllIndexCategories = (
	select: readonly string[] = ["v1-name", "v1-parent"],
) =>
	getAll("/api/unstable/index/entities/categories", IndexEntityCategory, {
		select,
	});

export const getIndexDimensions = async (
	entity: IndexEntityKind,
	query: {
		term?: string;
		select?: readonly string[];
		trait?: readonly string[];
	},
) => {
	const { body, headers } = await ioFetch(
		indexUrl("/api/unstable/index/dimensions"),
		z.object({ body: IndexDimensions, headers: z.object(headersOnly) }),
		searchParameters(defined({ entity, ...query })),
		"application/json",
		undefined,
		await indexFetcher(),
	);
	return {
		dimensions: body,
		caching: pick(headers, ["cache-control", "last-modified"]),
	};
};
