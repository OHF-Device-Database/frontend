import { afterEach, beforeEach, describe, test, vi } from "vitest";

import {
	deviceDirectory,
	proposalMode,
	ProposalPermissionError,
	ProposalSessionError,
	submitProposals,
	traitFile,
	traitSource,
} from "../src/io/contribution";
import { getIndexTraits } from "../src/io/index-api";
import {
	GitHubApiError,
	parseRepository,
} from "../src/io/vendor/github/contribution";
import { indexFetch, requested } from "./fixtures/index/fetch";
import type { IoProposalChange } from "../src/io/proposal";

vi.mock("astro:env/server", () => ({
	API_AUTHORITY: "https://index.example",
	DATA_REPOSITORY: "",
}));

// in the recorded index, see test/fixtures/index
const HUE_BRIDGE_PRO = "58218caf-73c2-4f61-bce3-2bdfc329bbe8";
const SHELLY_VINTAGE = "6103d3b3-851e-46bd-8ef0-c6c4ac259113";
const DIR = "entities/devices/58/21/58218caf-73c2-4f61-bce3-2bdfc329bbe8";

beforeEach(() => {
	vi.stubGlobal("fetch", indexFetch());
});
afterEach(() => {
	vi.unstubAllGlobals();
});

const definition = async (id: string) => {
	const [found] = await getIndexTraits("device", [id]);
	if (typeof found === "undefined") {
		throw new Error(id);
	}
	return found;
};

const parsed = (content: string | undefined): unknown =>
	JSON.parse(content ?? "null");

const change = (
	field: string,
	value: string,
	display = value,
	source = "",
): IoProposalChange => ({
	field,
	value,
	display,
	current: "",
	source,
});

describe("traitSource", () => {
	test("is community, with the source when it's a link", (t) => {
		t.expect(traitSource("https://example.com/box")).toEqual({
			kind: "community",
			url: "https://example.com/box",
		});
		t.expect(traitSource("on the box")).toEqual({ kind: "community" });
		t.expect(traitSource("javascript:alert(1)")).toEqual({ kind: "community" });
	});
});

describe("traitFile", () => {
	const source = { kind: "community" } as const;
	const file = async (trait: string, value: string) =>
		traitFile(await definition(trait), HUE_BRIDGE_PRO, value, source);

	test("writes a value next to the others", async (t) => {
		t.expect(await file("v1-name", "Hue Bridge Pro")).toEqual({
			path: `${DIR}/v1-name.json`,
			content:
				'{\n  "value": "Hue Bridge Pro",\n  "source": {\n    "kind": "community"\n  }\n}\n',
		});
	});

	test("writes a toggle as a boolean", async (t) => {
		const { content } = await file("v1-local-operation", "false");
		t.expect(parsed(content)).toEqual({ value: false, source });
	});

	test("links entities", async (t) => {
		const { content } = await file(
			"v1-brand",
			"edff7924-c276-558f-b9b3-b287d677999d",
		);
		t.expect(parsed(content)).toEqual({
			link: "entity:brand:edff7924-c276-558f-b9b3-b287d677999d",
			source,
		});
	});

	test("writes a whole list in order, the main one first", async (t) => {
		const { path, content } = await file(
			"v1-categories",
			"smart-home-hub,lighting",
		);
		t.expect(path).toBe(`${DIR}/v1-categories.json`);
		t.expect(parsed(content)).toEqual({
			links: ["entity:category:smart-home-hub", "entity:category:lighting"],
			source,
		});
	});

	test("writes a list of one", async (t) => {
		const { content } = await file("v1-categories", "lighting");
		t.expect(parsed(content)).toEqual({
			links: ["entity:category:lighting"],
			source,
		});
	});
});

describe("deviceDirectory", () => {
	test("shards uuids and takes nothing else", (t) => {
		t.expect(deviceDirectory(HUE_BRIDGE_PRO)).toBe(DIR);
		t.expect(() => deviceDirectory("../../traits")).toThrow();
	});
});

describe("parseRepository", () => {
	test("takes owner/name only", (t) => {
		t.expect(parseRepository("OHF-Device-Database/data-testing")).toEqual({
			owner: "OHF-Device-Database",
			name: "data-testing",
		});
		t.expect(parseRepository("")).toBeUndefined();
		t.expect(parseRepository("a/b/c")).toBeUndefined();
	});
});

type Call = { method: string; path: string; body: unknown };

/**
 * enough of github's rest api for one contributor: `upstream/data` with a
 * `main` branch, forked to `contributor/data`
 */
const fakeGitHub = (
	options: {
		forkReadyAfter?: number;
		existingFiles?: Record<string, string>;
		failPut?: string;
		failPutStatus?: number;
		failFirstPull?: boolean;
		status?: number;
		forkStatus?: number;
		forkMessage?: string;
		staleFork?: boolean;
	} = {},
) => {
	const calls: Call[] = [];
	const pulls = new Map<string, { html_url: string }>();
	const branches = new Set<string>();
	const contents = new Map<string, string>();
	let refAttempts = 0;
	let failPull = options.failFirstPull;
	let synced = !options.staleFork;

	const reply = (status: number, body?: unknown) =>
		new Response(typeof body !== "undefined" ? JSON.stringify(body) : null, {
			status,
		});

	const fetch: typeof globalThis.fetch = (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		const method = init?.method ?? "GET";
		const body: unknown =
			typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
		const path = decodeURIComponent(url.pathname) + url.search;
		calls.push({ method, path, body });

		if (typeof options.status !== "undefined") {
			return Promise.resolve(reply(options.status, { message: "nope" }));
		}

		const route = `${method} ${decodeURIComponent(url.pathname)}`;
		if (route === "GET /repos/upstream/data") {
			return Promise.resolve(
				reply(200, {
					name: "data",
					owner: { login: "upstream" },
					default_branch: "main",
				}),
			);
		}
		if (route === "POST /repos/upstream/data/forks") {
			if (typeof options.forkStatus !== "undefined") {
				return Promise.resolve(
					reply(options.forkStatus, { message: options.forkMessage ?? "no" }),
				);
			}
			return Promise.resolve(
				reply(202, {
					name: "data",
					owner: { login: "contributor" },
					default_branch: "main",
				}),
			);
		}
		if (route === "GET /repos/upstream/data/git/ref/heads/main") {
			return Promise.resolve(reply(200, { object: { sha: "main-sha" } }));
		}
		if (route === "POST /repos/contributor/data/git/refs") {
			refAttempts++;
			if (refAttempts <= (options.forkReadyAfter ?? 0)) {
				return Promise.resolve(reply(404, { message: "Not Found" }));
			}
			if (!synced) {
				return Promise.resolve(
					reply(422, { message: "Object does not exist" }),
				);
			}
			const { ref } = body as { ref: string };
			if (branches.has(ref)) {
				return Promise.resolve(
					reply(422, { message: "Reference already exists" }),
				);
			}
			branches.add(ref);
			return Promise.resolve(reply(201, {}));
		}
		if (route === "POST /repos/contributor/data/merge-upstream") {
			synced = true;
			return Promise.resolve(reply(200, {}));
		}
		if (route.startsWith("GET /repos/contributor/data/contents/")) {
			const file = decodeURIComponent(url.pathname).replace(
				"/repos/contributor/data/contents/",
				"",
			);
			const content = contents.get(url.searchParams.get("ref") ?? "");
			if (content) {
				return Promise.resolve(reply(200, { sha: "written", content }));
			}
			const sha = options.existingFiles?.[file];
			return Promise.resolve(
				typeof sha !== "undefined"
					? reply(200, { sha })
					: reply(404, { message: "Not Found" }),
			);
		}
		if (route.startsWith("PUT /repos/contributor/data/contents/")) {
			if (
				typeof options.failPut !== "undefined" &&
				route.includes(options.failPut)
			) {
				return Promise.resolve(
					reply(options.failPutStatus ?? 500, { message: "oops" }),
				);
			}
			const { branch, content } = body as { branch: string; content: string };
			contents.set(branch, content);
			return Promise.resolve(reply(201, {}));
		}
		if (route === "GET /repos/upstream/data/pulls") {
			const pull = pulls.get(url.searchParams.get("head") ?? "");
			return Promise.resolve(reply(200, pull ? [pull] : []));
		}
		if (route === "POST /repos/upstream/data/pulls") {
			if (failPull) {
				failPull = false;
				return Promise.resolve(reply(500));
			}
			const pull = {
				html_url: `https://github.com/upstream/data/pull/${pulls.size + 1}`,
			};
			pulls.set((body as { head: string }).head, pull);
			return Promise.resolve(reply(201, pull));
		}
		return Promise.resolve(reply(500, { message: `unexpected ${route}` }));
	};

	return { fetch, calls };
};

const trace = (calls: Call[]) =>
	calls.map(({ method, path }) => `${method} ${path}`);

const traitsOf = (changes: IoProposalChange[]) =>
	getIndexTraits(
		"device",
		changes.map(({ field }) => field),
	);

const submit = async (
	github: ReturnType<typeof fakeGitHub>,
	changes: IoProposalChange[],
	deviceId = HUE_BRIDGE_PRO,
	submissionId = "edit-1",
) =>
	submitProposals(
		{
			submissionId,
			deviceId,
			token: "gho_contributor",
			changes,
			deviceName: "Hue Bridge (BSB003)",
			pageUrl: `https://example.com/devices/${deviceId}`,
			traits: await traitsOf(changes),
		},
		{
			repository: "upstream/data",
			github: { fetch: github.fetch, wait: () => Promise.resolve() },
		},
	);

describe("submitProposals", () => {
	test("opens one pull request per changed trait through a fork", async (t) => {
		const github = fakeGitHub({
			existingFiles: { [`${DIR}/v1-name.json`]: "name-sha" },
		});
		const result = await submit(github, [
			{
				...change(
					"v1-name",
					"Hue Bridge Pro (BSB003)",
					"Hue Bridge Pro (BSB003)",
					"https://example.com/box",
				),
				current: "Hue Bridge (BSB003)",
			},
			change("v1-local-operation", "false", "Requires internet"),
		]);

		t.expect(result).toEqual({
			proposals: [
				{
					field: "v1-name",
					value: "Hue Bridge Pro (BSB003)",
					url: "https://github.com/upstream/data/pull/1",
				},
				{
					field: "v1-local-operation",
					value: "Requires internet",
					url: "https://github.com/upstream/data/pull/2",
				},
			],
			failed: [],
		});

		const branchOf = (file: string) =>
			(
				github.calls.find((c) => c.method === "PUT" && c.path.includes(file))
					?.body as { branch: string }
			).branch;
		const name = branchOf("v1-name.json");
		const connection = branchOf("v1-local-operation.json");
		if (process.env["TRACE"]) {
			console.log(trace(github.calls).join("\n"));
		}
		// the fork once, then each trait on its own branch, side by side
		t.expect(trace(github.calls).slice(0, 3)).toEqual([
			"GET /repos/upstream/data",
			"POST /repos/upstream/data/forks",
			"GET /repos/upstream/data/git/ref/heads/main",
		]);
		const perTrait = (file: string, branch: string) =>
			github.calls
				.slice(3)
				.filter(
					({ path, body }) =>
						path.includes(file) || JSON.stringify(body ?? {}).includes(branch),
				)
				.map(({ method, path }) => `${method} ${path}`);
		t.expect(perTrait("v1-name.json", name)).toEqual([
			"POST /repos/contributor/data/git/refs",
			`GET /repos/contributor/data/contents/${DIR}/v1-name.json?ref=${name}`,
			`PUT /repos/contributor/data/contents/${DIR}/v1-name.json`,
			"POST /repos/upstream/data/pulls",
		]);
		t.expect(perTrait("v1-local-operation.json", connection)).toEqual([
			"POST /repos/contributor/data/git/refs",
			`GET /repos/contributor/data/contents/${DIR}/v1-local-operation.json?ref=${connection}`,
			`PUT /repos/contributor/data/contents/${DIR}/v1-local-operation.json`,
			"POST /repos/upstream/data/pulls",
		]);
		t.expect(github.calls).toHaveLength(13);

		const call = (method: string, match: string) =>
			github.calls.find(
				(c) =>
					c.method === method &&
					(c.path.includes(match) ||
						JSON.stringify(c.body ?? {}).includes(match)),
			)?.body;
		t.expect(call("POST", `refs/heads/${name}`)).toEqual({
			ref: `refs/heads/${name}`,
			sha: "main-sha",
		});
		const put = call("PUT", "v1-name.json") as {
			content: string;
			sha?: string;
			branch: string;
		};
		t.expect(put.sha).toBe("name-sha");
		t.expect(put.branch).toBe(name);
		t.expect(
			JSON.parse(
				new TextDecoder().decode(
					Uint8Array.from(atob(put.content), (c) => c.codePointAt(0) ?? 0),
				),
			),
		).toEqual({
			value: "Hue Bridge Pro (BSB003)",
			source: { kind: "community", url: "https://example.com/box" },
		});
		t.expect(
			(call("PUT", "v1-local-operation.json") as { sha?: string }).sha,
		).toBeUndefined();
		t.expect(call("POST", `contributor:${name}`)).toEqual({
			title: "Change name of Hue Bridge (BSB003)",
			body: [
				`Proposed on the device page: https://example.com/devices/${HUE_BRIDGE_PRO}`,
				"Name: Hue Bridge (BSB003) → Hue Bridge Pro (BSB003)",
				"Source: https://example.com/box",
			].join("\n\n"),
			head: `contributor:${name}`,
			base: "main",
			maintainer_can_modify: true,
		});
	});

	test("reuses a lost result only for the same edit and field contents", async (t) => {
		const github = fakeGitHub();
		const name = change("v1-name", "New name");
		const first = await submit(github, [name]);
		t.expect(await submit(github, [name])).toEqual(first);
		await submit(github, [{ ...name, source: "Updated source" }]);
		await submit(github, [name], HUE_BRIDGE_PRO, "edit-2");
		t.expect(
			trace(github.calls).filter((call) => call.endsWith("/pulls")),
		).toHaveLength(3);
	});

	test("resumes after a commit without writing the file again", async (t) => {
		const github = fakeGitHub({ failFirstPull: true });
		const changes = [change("v1-name", "New name")];
		vi.spyOn(console, "error").mockImplementation(() => {});
		t.expect((await submit(github, changes)).failed).toEqual(["v1-name"]);
		vi.restoreAllMocks();
		t.expect((await submit(github, changes)).proposals).toHaveLength(1);
		t.expect(
			github.calls.filter(({ method }) => method === "PUT"),
		).toHaveLength(1);
	});

	test("waits for a fresh fork", async (t) => {
		const github = fakeGitHub({ forkReadyAfter: 2 });
		const result = await submit(github, [change("v1-name", "Hue Bridge Pro")]);
		t.expect(result.failed).toEqual([]);
		t.expect(
			trace(github.calls).filter((call) => call.endsWith("/git/refs")),
		).toHaveLength(3);
	});

	test("proposes a list of categories in one pull request", async (t) => {
		const github = fakeGitHub();
		await submit(
			github,
			[
				change(
					"v1-categories",
					"device-tracker,networking",
					"Device tracker, Networking",
				),
			],
			SHELLY_VINTAGE,
		);
		t.expect(
			trace(github.calls).filter((call) => call.startsWith("PUT")),
		).toEqual([
			"PUT /repos/contributor/data/contents/entities/devices/61/03/6103d3b3-851e-46bd-8ef0-c6c4ac259113/v1-categories.json",
		]);
		t.expect(
			trace(github.calls).filter((call) => call.endsWith("/pulls")),
		).toHaveLength(1);
	});

	test("reports a failed trait and opens the others", async (t) => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const github = fakeGitHub({ failPut: "v1-name.json" });
		const result = await submit(github, [
			change("v1-name", "Hue Bridge Pro"),
			change("v1-local-operation", "false"),
		]);
		t.expect(result.failed).toEqual(["v1-name"]);
		t.expect(result.proposals.map(({ field }) => field)).toEqual([
			"v1-local-operation",
		]);
		vi.restoreAllMocks();
	});

	test("a github app that may not fork fails the submit as a permission, not a session", async (t) => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const github = fakeGitHub({
			forkStatus: 403,
			forkMessage: "Resource not accessible by integration",
		});
		await t
			.expect(submit(github, [change("v1-name", "Hue Bridge Pro")]))
			.rejects.toBeInstanceOf(ProposalPermissionError);
		// the server log says what github said, the token stays out of it
		t.expect(warn).toHaveBeenCalledWith(
			"github answered <403> to POST repos/upstream/data/forks: Resource not accessible by integration",
		);
		t.expect(JSON.stringify(warn.mock.calls)).not.toContain("gho_");
		vi.restoreAllMocks();
	});

	test("a fork github refuses otherwise isn't a session problem", async (t) => {
		const github = fakeGitHub({ forkStatus: 403, forkMessage: "rate limit" });
		await t
			.expect(submit(github, [change("v1-name", "Hue Bridge Pro")]))
			.rejects.toBeInstanceOf(GitHubApiError);
	});

	test("syncs an older fork once for all traits", async (t) => {
		const github = fakeGitHub({ staleFork: true });
		const result = await submit(github, [
			change("v1-name", "Hue Bridge Pro"),
			change("v1-local-operation", "false"),
		]);
		t.expect(result.failed).toEqual([]);
		t.expect(
			trace(github.calls).filter((call) => call.endsWith("/merge-upstream")),
		).toHaveLength(1);
	});

	test("a rejected session fails the submit", async (t) => {
		const github = fakeGitHub({ status: 401 });
		await t
			.expect(submit(github, [change("v1-name", "Hue Bridge Pro")]))
			.rejects.toBeInstanceOf(ProposalSessionError);
	});

	test("keeps the opened pull requests when another is turned away", async (t) => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		const github = fakeGitHub({ failPut: "v1-name.json", failPutStatus: 401 });
		const result = await submit(github, [
			change("v1-name", "Hue Bridge Pro"),
			change("v1-local-operation", "false"),
		]);
		t.expect(result.failed).toEqual(["v1-name"]);
		t.expect(result.proposals.map(({ field }) => field)).toEqual([
			"v1-local-operation",
		]);
		vi.restoreAllMocks();
	});

	test("makes up links without a data repository", async (t) => {
		const changes = [change("v1-name", "Hue Bridge Pro")];
		const traits = await traitsOf(changes);
		const fetch = indexFetch();
		vi.stubGlobal("fetch", fetch);
		const result = await submitProposals({
			submissionId: "edit-1",
			deviceId: HUE_BRIDGE_PRO,
			token: "gho_contributor",
			changes,
			deviceName: "Hue Bridge (BSB003)",
			traits,
		});
		t.expect(result.proposals[0]?.url).toMatch(
			/^https:\/\/example\.com\/mock-pull-request\/58218caf-v1-name-/,
		);
		// nothing goes to github, nor to the index again
		t.expect(requested(fetch)).toEqual([]);
	});
});

describe("proposalMode", () => {
	test("opens pull requests with a data repository", (t) => {
		vi.stubEnv("DEV", false);
		t.expect(proposalMode("OHF-Device-Database/data-testing")).toBe("github");
		vi.unstubAllEnvs();
	});

	test("mocks without one only under astro dev", (t) => {
		t.expect(proposalMode("")).toBe("mock");
		vi.stubEnv("DEV", false);
		t.expect(proposalMode("")).toBe("unavailable");
		vi.unstubAllEnvs();
	});

	test("never mocks a repository that doesn't parse", (t) => {
		t.expect(proposalMode("not a repository")).toBe("unavailable");
	});
});
