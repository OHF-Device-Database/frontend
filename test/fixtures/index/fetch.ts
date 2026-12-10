import { readFile } from "node:fs/promises";

import { vi } from "vitest";

/*
 * the index api for tests, answered from the recorded responses next to this
 * file. stub `fetch` with it and mock `API_AUTHORITY` as {@link INDEX}
 */

export const INDEX = "https://index.example";

const PREFIX = "/api/unstable/index/";

const fixture = async (name: string): Promise<unknown> =>
	JSON.parse(await readFile(new URL(name, import.meta.url), "utf8"));

const json = (body: unknown, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-cache",
			...headers,
		},
	});

const notFound = () => new Response("Not Found", { status: 404 });

// a page of a listing with the headers the index sends, `total` items in all.
// like the index, sizes outside 10 to 50 are refused
const listing = async (url: URL, name: string, total: number) => {
	const size = Number(url.searchParams.get("size") ?? 20);
	if (!Number.isInteger(size) || size < 10 || size > 50) {
		return new Response("invalid parameters", { status: 400 });
	}
	const items = (await fixture(name)) as unknown[];
	const page = Number(url.searchParams.get("page") ?? 0);
	const pages = Math.max(1, Math.ceil(total / size));
	const start = page * size;
	const at = (index: number) => {
		const link = new URL(url);
		if (index === 0) {
			link.searchParams.delete("page");
		} else {
			link.searchParams.set("page", String(index));
		}
		return link.toString();
	};
	const links = [
		`<${at(0)}>; rel="first"`,
		`<${at(pages - 1)}>; rel="last"`,
		...(page < pages - 1 ? [`<${at(page + 1)}>; rel="next"`] : []),
	];
	return json(items, {
		"content-range": `items ${start}-${start + items.length}/${total}`,
		link: links.join(", "),
	});
};

const entity = (name: string) =>
	fixture(name).then(
		(body) => json(body),
		() => notFound(),
	);

const respond = (url: URL): Promise<Response> | Response => {
	if (!url.pathname.startsWith(PREFIX)) {
		return notFound();
	}
	const path = url.pathname.slice(PREFIX.length);
	const query = url.searchParams;
	const [kind, id] = path.replace(/^entities\//, "").split("/");

	if (path === "traits/device/v1-brand/options") {
		return query.get("term") === "sign"
			? listing(url, "brand-options-sign.json", 5)
			: listing(url, "brand-options.json", 1325);
	}
	if (path === "traits/device/v1-categories/options") {
		// two pages at the client's size of 50, like the index's 69
		const page = query.get("page") ?? "0";
		return ["0", "1"].includes(page)
			? listing(url, `category-options-${page}.json`, 69)
			: notFound();
	}
	if (path.startsWith("traits/device/")) {
		const trait = path.slice("traits/device/".length);
		return fixture("traits-device.json").then((body) => {
			const definition = (body as { id: string }[]).find(
				({ id }) => id === trait,
			);
			return typeof definition !== "undefined" ? json(definition) : notFound();
		});
	}
	if (path === "entities/categories") {
		// two pages at the client's size of 50, like the index's 69
		const page = query.get("page") ?? "0";
		return ["0", "1"].includes(page)
			? listing(url, `categories-${page}.json`, 69)
			: notFound();
	}
	if (
		path.startsWith("entities/") &&
		(kind === "devices" || kind === "brands") &&
		typeof id !== "undefined" &&
		/^[\w-]+$/.test(id)
	) {
		return entity(`${kind}/${id}.json`);
	}
	return notFound();
};

const urlOf = (input: Parameters<typeof fetch>[0]) =>
	new URL(input instanceof Request ? input.url : input);

/** a `fetch` answering like the index, its calls recorded */
export const indexFetch = () =>
	vi.fn<typeof fetch>((input, init) => {
		init?.signal?.throwIfAborted();
		const url = urlOf(input);
		return Promise.resolve(url.origin === INDEX ? respond(url) : notFound());
	});

/** the urls a stubbed `fetch` was asked for */
export const requested = (stub: ReturnType<typeof indexFetch>): URL[] =>
	stub.mock.calls.map(([input]) => urlOf(input));
