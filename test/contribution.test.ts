import { describe, test, vi } from "vitest";

import {
	branchName,
	deviceDirectory,
	proposalMode,
	ProposalPermissionError,
	ProposalSessionError,
	ProposalsUnavailableError,
	submitProposals,
	traitFiles,
	traitSource,
} from "../src/io/contribution";
import { getIndexTraits } from "../src/io/index-api";
import { parseRepository } from "../src/io/vendor/github/contribution";
import type { IoProposalChange } from "../src/io/proposal";

const env = vi.hoisted(() => ({ PROPOSALS_MOCK: false }));

vi.mock("astro:env/server", () => ({
	API_AUTHORITY: "https://example.com",
	INDEX_API_MOCK: true,
	DATA_REPOSITORY: "",
	get PROPOSALS_MOCK() {
		return env.PROPOSALS_MOCK;
	},
}));

// in the mocked index, see src/io/mock/index-api.json
const HUE_BRIDGE_PRO = "58218caf-73c2-4f61-bce3-2bdfc329bbe8";
const SHELLY_VINTAGE = "6103d3b3-851e-46bd-8ef0-c6c4ac259113";
const DIR = "entities/devices/58/21/58218caf-73c2-4f61-bce3-2bdfc329bbe8";

const definition = async (id: string) => {
	const { traits } = await getIndexTraits("device");
	const found = traits.find((trait) => trait.id === id);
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

describe("traitFiles", () => {
	const source = { kind: "community" } as const;

	test("writes a value next to the others", async (t) => {
		const files = traitFiles(
			await definition("v1-name"),
			HUE_BRIDGE_PRO,
			"Hue Bridge Pro",
			source,
		);
		t.expect(files.map(({ path }) => path)).toEqual([`${DIR}/v1-name.json`]);
		t.expect(files[0]?.content).toBe(
			'{\n  "value": "Hue Bridge Pro",\n  "source": {\n    "kind": "community"\n  }\n}\n',
		);
	});

	test("links entities", async (t) => {
		const [file] = traitFiles(
			await definition("v1-brand"),
			HUE_BRIDGE_PRO,
			"edff7924-c276-558f-b9b3-b287d677999d",
			source,
		);
		t.expect(parsed(file?.content)).toEqual({
			link: "entity:brand:edff7924-c276-558f-b9b3-b287d677999d",
			source,
		});
	});

	test("writes a whole list in order, one file of links", async (t) => {
		const files = traitFiles(
			await definition("v1-categories"),
			HUE_BRIDGE_PRO,
			"smart-home-hub,lighting",
			source,
		);
		t.expect(files.map(({ path, content }) => [path, parsed(content)])).toEqual(
			[
				[
					`${DIR}/v1-categories.json`,
					{
						links: [
							"entity:category:smart-home-hub",
							"entity:category:lighting",
						],
						source,
					},
				],
			],
		);
	});

	test("writes a reordered list as it is, the main one first", async (t) => {
		const files = traitFiles(
			await definition("v1-categories"),
			HUE_BRIDGE_PRO,
			"device-tracker,networking",
			source,
		);
		t.expect(parsed(files[0]?.content)).toEqual({
			links: ["entity:category:device-tracker", "entity:category:networking"],
			source,
		});
	});

	test("writes a list of one", async (t) => {
		const files = traitFiles(
			await definition("v1-categories"),
			HUE_BRIDGE_PRO,
			"lighting",
			source,
		);
		t.expect(parsed(files[0]?.content)).toEqual({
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

describe("branchName", () => {
	test("is the same for the same change only", async (t) => {
		const files = [{ path: "a.json", content: "1" }];
		const name = await branchName(HUE_BRIDGE_PRO, "v1-name", files);
		t.expect(name).toMatch(/^58218caf-v1-name-[0-9a-f]{8}$/);
		t.expect(await branchName(HUE_BRIDGE_PRO, "v1-name", files)).toBe(name);
		t.expect(
			await branchName(HUE_BRIDGE_PRO, "v1-name", [
				{ path: "a.json", content: "2" },
			]),
		).not.toBe(name);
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
		existingBranches?: Record<string, string>;
		failPut?: string;
		status?: number;
		forkStatus?: number;
		forkMessage?: string;
		staleFork?: boolean;
	} = {},
) => {
	const calls: Call[] = [];
	const branches = new Map(Object.entries(options.existingBranches ?? {}));
	const pulls: { head: string; url: string }[] = [];
	for (const [branch, url] of branches) {
		if (url !== "") {
			pulls.push({ head: `contributor:${branch}`, url });
		}
	}
	let refAttempts = 0;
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
			const ref = (body as { ref: string }).ref.replace("refs/heads/", "");
			if (branches.has(ref)) {
				return Promise.resolve(
					reply(422, { message: "Reference already exists" }),
				);
			}
			branches.set(ref, "");
			return Promise.resolve(reply(201, {}));
		}
		if (route === "POST /repos/contributor/data/merge-upstream") {
			synced = true;
			return Promise.resolve(reply(200, {}));
		}
		if (route.startsWith("PATCH /repos/contributor/data/git/refs/heads/")) {
			return Promise.resolve(reply(200, {}));
		}
		if (route.startsWith("GET /repos/contributor/data/contents/")) {
			const file = decodeURIComponent(url.pathname).replace(
				"/repos/contributor/data/contents/",
				"",
			);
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
				return Promise.resolve(reply(500, { message: "oops" }));
			}
			return Promise.resolve(reply(201, {}));
		}
		if (route === "POST /repos/upstream/data/pulls") {
			const { head } = body as { head: string };
			const url = `https://github.com/upstream/data/pull/${pulls.length + 1}`;
			pulls.push({ head, url });
			return Promise.resolve(reply(201, { html_url: url }));
		}
		if (route === "GET /repos/upstream/data/pulls") {
			const head = url.searchParams.get("head");
			return Promise.resolve(
				reply(
					200,
					pulls
						.filter((pull) => pull.head === head)
						.map(({ url }) => ({ html_url: url })),
				),
			);
		}
		return Promise.resolve(reply(500, { message: `unexpected ${route}` }));
	};

	return { fetch, calls };
};

const trace = (calls: Call[]) =>
	calls.map(({ method, path }) => `${method} ${path}`);

const submit = (
	github: ReturnType<typeof fakeGitHub>,
	changes: IoProposalChange[],
	deviceId = HUE_BRIDGE_PRO,
) =>
	submitProposals(
		{
			deviceId,
			token: "gho_contributor",
			changes,
			pageUrl: `https://example.com/devices/${deviceId}`,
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

		const [name, connection] = await Promise.all([
			branchName(HUE_BRIDGE_PRO, "v1-name", [
				{
					path: `${DIR}/v1-name.json`,
					content: `${JSON.stringify(
						{
							value: "Hue Bridge Pro (BSB003)",
							source: { kind: "community", url: "https://example.com/box" },
						},
						null,
						2,
					)}\n`,
				},
			]),
			branchName(HUE_BRIDGE_PRO, "v1-local-operation", [
				{
					path: `${DIR}/v1-local-operation.json`,
					content: `${JSON.stringify(
						// toggles are booleans in the data
						{ value: false, source: { kind: "community" } },
						null,
						2,
					)}\n`,
				},
			]),
		]);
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
		t.expect(github.calls).toHaveLength(11);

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

	test("waits for a fresh fork", async (t) => {
		const github = fakeGitHub({ forkReadyAfter: 2 });
		const result = await submit(github, [change("v1-name", "Hue Bridge Pro")]);
		t.expect(result.failed).toEqual([]);
		t.expect(
			trace(github.calls).filter((call) => call.endsWith("/git/refs")),
		).toHaveLength(3);
	});

	test("answers with the open pull request when the change was proposed before", async (t) => {
		const files = traitFiles(
			await definition("v1-name"),
			HUE_BRIDGE_PRO,
			"Hue Bridge Pro",
			{ kind: "community" },
		);
		const branch = await branchName(HUE_BRIDGE_PRO, "v1-name", files);
		const github = fakeGitHub({
			existingBranches: { [branch]: "https://github.com/upstream/data/pull/7" },
		});
		const result = await submit(github, [change("v1-name", "Hue Bridge Pro")]);
		t.expect(result.proposals[0]?.url).toBe(
			"https://github.com/upstream/data/pull/7",
		);
		t.expect(trace(github.calls).some((call) => call.startsWith("PUT"))).toBe(
			false,
		);
	});

	test("resets a branch left without a pull request", async (t) => {
		const files = traitFiles(
			await definition("v1-name"),
			HUE_BRIDGE_PRO,
			"Hue Bridge Pro",
			{ kind: "community" },
		);
		const branch = await branchName(HUE_BRIDGE_PRO, "v1-name", files);
		const github = fakeGitHub({ existingBranches: { [branch]: "" } });
		const result = await submit(github, [change("v1-name", "Hue Bridge Pro")]);
		t.expect(result.proposals).toHaveLength(1);
		t.expect(trace(github.calls)).toContain(
			`PATCH /repos/contributor/data/git/refs/heads/${branch}`,
		);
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

	test("a token without the scope fails the submit as a session", async (t) => {
		const github = fakeGitHub({ forkStatus: 404 });
		vi.spyOn(console, "warn").mockImplementation(() => {});
		await t
			.expect(submit(github, [change("v1-name", "Hue Bridge Pro")]))
			.rejects.toBeInstanceOf(ProposalSessionError);
	});

	test("syncs an older fork that lacks the upstream head", async (t) => {
		const github = fakeGitHub({ staleFork: true });
		const result = await submit(github, [change("v1-name", "Hue Bridge Pro")]);
		t.expect(result.failed).toEqual([]);
		t.expect(trace(github.calls)).toContain(
			"POST /repos/contributor/data/merge-upstream",
		);
	});

	test("opens nothing for a device the index doesn't know", async (t) => {
		const github = fakeGitHub();
		const result = await submit(
			github,
			[change("v1-name", "Hue Bridge Pro")],
			"00000000-0000-4000-8000-000000000000",
		);
		t.expect(result).toEqual({ proposals: [], failed: ["v1-name"] });
		t.expect(github.calls).toEqual([]);
	});

	test("a rejected session fails the submit", async (t) => {
		const github = fakeGitHub({ status: 401 });
		await t
			.expect(submit(github, [change("v1-name", "Hue Bridge Pro")]))
			.rejects.toBeInstanceOf(ProposalSessionError);
	});

	test("makes up links without a data repository", async (t) => {
		const fetch = vi.fn<typeof globalThis.fetch>();
		vi.stubGlobal("fetch", fetch);
		const result = await submitProposals({
			deviceId: HUE_BRIDGE_PRO,
			token: "gho_contributor",
			changes: [change("v1-name", "Hue Bridge Pro")],
		});
		t.expect(result.proposals[0]?.url).toMatch(
			/^https:\/\/example\.com\/mock-pull-request\/58218caf-v1-name-/,
		);
		t.expect(fetch).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	test("refuses without a data repository in a build", async (t) => {
		vi.stubEnv("DEV", false);
		const fetch = vi.fn<typeof globalThis.fetch>();
		vi.stubGlobal("fetch", fetch);
		await t
			.expect(
				submitProposals({
					deviceId: HUE_BRIDGE_PRO,
					token: "gho_contributor",
					changes: [change("v1-name", "Hue Bridge Pro")],
				}),
			)
			.rejects.toBeInstanceOf(ProposalsUnavailableError);
		t.expect(fetch).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
});

describe("proposalMode", () => {
	test("opens pull requests with a data repository", (t) => {
		vi.stubEnv("DEV", false);
		t.expect(proposalMode("OHF-Device-Database/data-testing")).toBe("github");
		vi.unstubAllEnvs();
	});

	test("mocks without one only under astro dev or when asked to", (t) => {
		t.expect(proposalMode("")).toBe("mock");
		vi.stubEnv("DEV", false);
		t.expect(proposalMode("")).toBe("unavailable");
		env.PROPOSALS_MOCK = true;
		t.expect(proposalMode("")).toBe("mock");
		env.PROPOSALS_MOCK = false;
		vi.unstubAllEnvs();
	});

	test("never mocks a repository that doesn't parse", (t) => {
		t.expect(proposalMode("not a repository")).toBe("unavailable");
	});
});
