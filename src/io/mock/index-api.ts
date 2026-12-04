import { dataTranslation } from "../language";
import data from "./index-api.json";

/*
 * answers `/api/unstable/index/*` like the api's openapi document describes,
 * from a few real devices, their brands, every category and the editable
 * trait definitions out of the data repository. regenerate the data with
 * `node scripts/mock-index.mjs <data-repo-clone>`.
 *
 * server only: the index client calls it in process, `src/pages/api/unstable/index`
 * serves it to the browser
 */

const BASE = "/api/unstable/index";
const MAX_AGE = "max-age=1800";
const DEFAULT_SIZE = 30;

type Entity = {
	id: string;
	traits: Record<string, unknown>;
};

const KINDS = {
	devices: data.devices as Entity[],
	brands: data.brands as Entity[],
	categories: data.categories as Entity[],
} as const;

// urls are stored relative to the api root
const absolute = (body: unknown, origin: string): string =>
	JSON.stringify(body).replaceAll(`"${BASE}/`, `"${origin}${BASE}/`);

const json = (body: unknown, origin: string, headers: HeadersInit = {}) =>
	new Response(absolute(body, origin), {
		status: 200,
		headers: {
			"content-type": "application/json",
			"cache-control": MAX_AGE,
			"access-control-allow-origin": "*",
			...headers,
		},
	});

const notFound = () =>
	new Response("not found", {
		status: 404,
		headers: { "content-type": "text/plain" },
	});

const nameOf = (entity: Entity): string => {
	const name = entity.traits["v1-name"] as
		| { value?: unknown; translations?: Record<string, { value?: unknown }> }
		| undefined;
	const value =
		name?.value ??
		(typeof name?.translations !== "undefined"
			? dataTranslation(name.translations)?.value
			: undefined);
	return typeof value === "string" ? value : "";
};

const selected = (entity: Entity, select: string[]): Entity =>
	select.length === 0
		? entity
		: {
				...entity,
				traits: Object.fromEntries(
					Object.entries(entity.traits).filter(([trait]) =>
						select.includes(trait),
					),
				),
			};

const parentOf = (entity: Entity): string | undefined =>
	(entity.traits["v1-parent"] as { value?: { id?: string } } | undefined)?.value
		?.id;

const page = (url: URL, items: unknown[]): Response => {
	const size = Number(url.searchParams.get("size") || DEFAULT_SIZE);
	const current = Number(url.searchParams.get("page") || 0);
	const pages = Math.max(1, Math.ceil(items.length / size));
	const start = current * size;
	const slice = items.slice(start, start + size);

	const at = (index?: number) => {
		const target = new URL(url);
		if (typeof index === "undefined") {
			target.searchParams.delete("page");
		} else {
			target.searchParams.set("page", String(index));
		}
		return target.toString();
	};
	const link = [
		current > 0 ? `<${at(current - 1)}>; rel="prev"` : undefined,
		current < pages - 1 ? `<${at(current + 1)}>; rel="next"` : undefined,
		`<${at(pages - 1)}>; rel="last"`,
		`<${at()}>; rel="first"`,
	]
		.filter((part) => typeof part !== "undefined")
		.join(", ");

	return json(slice, url.origin, {
		link,
		"content-range": `items ${start}-${start + slice.length}/${items.length}`,
		"access-control-expose-headers": "content-range, link",
	});
};

const listing = (url: URL, kind: keyof typeof KINDS): Response => {
	const term = url.searchParams.get("term")?.toLowerCase() ?? "";
	const select = url.searchParams.getAll("select");
	const parent = url.searchParams.get("parent");

	const items = KINDS[kind]
		.filter((entity) => nameOf(entity).toLowerCase().includes(term))
		.filter(
			(entity) =>
				kind !== "categories" ||
				parent === null ||
				(parent === "" ? !parentOf(entity) : parentOf(entity) === parent),
		)
		.map((entity) => selected(entity, select));

	return page(url, items);
};

export const mockIndexResponse = (url: URL): Response => {
	if (!url.pathname.startsWith(`${BASE}/`)) {
		return notFound();
	}
	const segments = url.pathname
		.slice(BASE.length + 1)
		.split("/")
		.map((segment) => decodeURIComponent(segment));

	switch (segments[0] ?? "") {
		case "traits": {
			if (segments.length === 1) {
				const entity = url.searchParams.get("entity");
				return json(
					data.traits.filter(
						(trait) => entity === null || trait.entity === entity,
					),
					url.origin,
				);
			}
			const trait = data.traits.find(
				({ entity, id }) => entity === segments[1] && id === segments[2],
			);
			return segments.length === 3 && typeof trait !== "undefined"
				? json(trait, url.origin)
				: notFound();
		}
		case "entities": {
			const kind = segments[1];
			if (typeof kind === "undefined" || !(kind in KINDS)) {
				return notFound();
			}
			const entities = KINDS[kind as keyof typeof KINDS];
			if (segments.length === 2) {
				return listing(url, kind as keyof typeof KINDS);
			}
			const entity = entities.find(({ id }) => id === segments[2]);
			return segments.length === 3 && typeof entity !== "undefined"
				? json(entity, url.origin)
				: notFound();
		}
		case "dimensions": {
			if (segments.length !== 1) {
				return notFound();
			}
			const entity = url.searchParams.get("entity");
			const select = url.searchParams.getAll("select");
			const dimensions: Record<string, unknown> =
				entity === "device" ? data.dimensions.device : {};
			return json(
				select.length === 0
					? dimensions
					: Object.fromEntries(
							Object.entries(dimensions).filter(([trait]) =>
								select.includes(trait),
							),
						),
				url.origin,
			);
		}
		default:
			return notFound();
	}
};

/** `fetch` for the index client, answering from the mock without a network */
export const mockIndexFetch: typeof fetch = (input, init) =>
	// answers at once, so only a signal that already gave up can stop it
	init?.signal?.aborted === true
		? Promise.reject(init.signal.reason as Error)
		: Promise.resolve(
				mockIndexResponse(
					new URL(input instanceof Request ? input.url : input.toString()),
				),
			);
