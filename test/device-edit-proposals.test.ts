import { afterEach, beforeEach, describe, test, vi } from "vitest";
import type { APIContext } from "astro";

import { POST } from "../src/pages/api/devices/[id]/proposals";

const state = vi.hoisted(() => ({ account: true }));

// in the mocked index, see src/io/mock/index-api.json
const HUE_BRIDGE_PRO = "58218caf-73c2-4f61-bce3-2bdfc329bbe8";
const SIGNIFY = "edff7924-c276-558f-b9b3-b287d677999d";
const ESPRESSIF = "e6b781b4-8a78-55b2-a301-02fa6b336d1c";
// categories entertainment, then speaker
const CHROMECAST = "58eb2152-f75a-40c8-9ea0-f8591c97f20e";

vi.mock("../src/utilities/feature", async (original) => ({
	...(await original<typeof import("../src/utilities/feature")>()),
	feature: (name: string) => (name === "account" ? state.account : false),
}));

vi.mock("../src/io/device", async (original) => ({
	...(await original<typeof import("../src/io/device")>()),
	getDevice: (id: string) =>
		Promise.resolve(
			id === HUE_BRIDGE_PRO || id === CHROMECAST
				? {
						device: {
							manufacturer: "Signify",
							model: "Hue White A19",
							model_id: "LWB010",
							categories: [{ id: "bulb" }],
							connectivity: "offline",
							count: 10,
							integration: { name: "Philips Hue", domain: "hue" },
							entities: [],
							versions: { software: [], hardware: [] },
							first_encountered: new Date("2026-01-01"),
						},
						caching: {},
					}
				: undefined,
		),
}));

vi.mock("astro:env/server", () => ({
	API_AUTHORITY: "https://example.com",
	INDEX_API_MOCK: true,
	DATA_REPOSITORY: "",
	PROPOSALS_MOCK: false,
}));

const TOKEN = JSON.stringify({
	token: "gho_abc",
	scope: "public_repo",
	expiresAt: Date.now() + 60 * 60 * 1000,
});

const post = (
	id: string,
	entries: [string, string | File][],
	cookies: Record<string, string> = { "github-token": TOKEN },
) => {
	const body = new FormData();
	for (const [key, value] of entries) {
		body.append(key, value);
	}

	return POST({
		params: { id },
		request: new Request(`https://example.com/api/devices/${id}/proposals`, {
			method: "POST",
			body,
		}),
		cookies: {
			get: (name: string) =>
				name in cookies ? { value: cookies[name] } : undefined,
		},
	} as unknown as APIContext);
};

const image = (bytes = 10, type = "image/jpeg") =>
	new File([new Uint8Array(bytes)], "photo.jpg", { type });

describe("POST /api/devices/[id]/proposals", () => {
	beforeEach(() => {
		state.account = true;
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test("is missing without the account feature", async (t) => {
		state.account = false;
		t.expect(
			(await post(HUE_BRIDGE_PRO, [["v1-name", "New name"]])).status,
		).toBe(404);
	});

	test("answers 503 in a build without a data repository, nothing is faked", async (t) => {
		vi.stubEnv("DEV", false);
		t.expect(
			(await post(HUE_BRIDGE_PRO, [["v1-name", "New name"]])).status,
		).toBe(503);
		vi.unstubAllEnvs();
	});

	test("needs a session", async (t) => {
		t.expect(
			(await post(HUE_BRIDGE_PRO, [["v1-name", "New name"]], {})).status,
		).toBe(401);
	});

	test("needs the scope to open pull requests", async (t) => {
		const token = JSON.stringify({
			token: "gho_abc",
			scope: "read:user",
			expiresAt: Date.now() + 60 * 60 * 1000,
		});
		t.expect(
			(
				await post(HUE_BRIDGE_PRO, [["v1-name", "New name"]], {
					"github-token": token,
				})
			).status,
		).toBe(401);
	});

	test("takes a github app's user token, which lists no scopes", async (t) => {
		const token = JSON.stringify({
			token: "ghu_abc",
			scope: "",
			expiresAt: Date.now() + 60 * 60 * 1000,
		});
		t.expect(
			(
				await post(HUE_BRIDGE_PRO, [["v1-name", "Hue Bridge Pro test"]], {
					"github-token": token,
				})
			).status,
		).toBe(201);
	});

	test("answers 404 for an unknown device", async (t) => {
		t.expect((await post("unknown", [["v1-name", "New name"]])).status).toBe(
			404,
		);
	});

	test("proposes only the changed traits, one each", async (t) => {
		const response = await post(HUE_BRIDGE_PRO, [
			["v1-name", "Hue Bridge Pro (BSB003)"],
			["v1-brand", SIGNIFY],
			["v1-categories", "smart-home-hub"],
			["v1-local-operation", "false"],
			["source.v1-name", "  https://example.com/box  "],
		]);
		t.expect(response.status).toBe(201);
		const { proposals } = (await response.json()) as {
			proposals: { field: string; value: string; url: string }[];
		};
		t.expect(proposals.map(({ field, value }) => [field, value])).toEqual([
			["v1-categories", "Smart home hub"],
			["v1-name", "Hue Bridge Pro (BSB003)"],
			["v1-local-operation", "Requires internet"],
		]);
		// DATA_REPOSITORY unset: made up links, nothing sent to github
		t.expect(proposals.find(({ field }) => field === "v1-name")?.url).toMatch(
			/^https:\/\/example\.com\/mock-pull-request\/58218caf-v1-name-[0-9a-f]{8}$/,
		);
	});

	test("proposes the whole ordered list of categories", async (t) => {
		const response = await post(CHROMECAST, [
			["v1-categories", "entertainment,speaker,smart-home-hub"],
		]);
		t.expect(response.status).toBe(201);
		const { proposals } = (await response.json()) as {
			proposals: { field: string; value: string }[];
		};
		t.expect(proposals).toMatchObject([
			{
				field: "v1-categories",
				value: "Entertainment, Speaker, Smart home hub",
			},
		]);
	});

	test("takes a new main category alone as a change", async (t) => {
		const response = await post(CHROMECAST, [
			["v1-categories", "speaker,entertainment"],
		]);
		t.expect(response.status).toBe(201);
		const unchanged = await post(CHROMECAST, [
			["v1-categories", "entertainment,speaker"],
		]);
		// nothing changed, nothing to propose
		t.expect(unchanged.status).toBe(400);
	});

	test("refuses an empty, repeated or unknown category list", async (t) => {
		for (const value of [
			"",
			"speaker,speaker",
			"speaker, speaker",
			"speaker,no-such-category",
		]) {
			const response = await post(CHROMECAST, [["v1-categories", value]]);
			t.expect(response.status).toBe(400);
			t.expect(await response.json()).toEqual({ field: "v1-categories" });
		}
	});

	test("takes spaces around a name as no change, and proposes it trimmed", async (t) => {
		const unchanged = await post(HUE_BRIDGE_PRO, [
			["v1-name", "  Hue Bridge (BSB003)  "],
		]);
		t.expect(unchanged.status).toBe(400);
		const response = await post(HUE_BRIDGE_PRO, [
			["v1-name", "  Hue Bridge Pro  "],
		]);
		t.expect(response.status).toBe(201);
		const { proposals } = (await response.json()) as {
			proposals: { value: string }[];
		};
		t.expect(proposals[0]?.value).toBe("Hue Bridge Pro");
	});

	test("shows brands by name", async (t) => {
		const response = await post(HUE_BRIDGE_PRO, [["v1-brand", ESPRESSIF]]);
		const { proposals } = (await response.json()) as {
			proposals: { value: string }[];
		};
		t.expect(proposals[0]?.value).toBe("Espressif");
	});

	test("rejects an invalid value", async (t) => {
		const response = await post(HUE_BRIDGE_PRO, [["v1-name", "ab"]]);
		t.expect(response.status).toBe(400);
		t.expect(await response.json()).toEqual({ field: "v1-name" });
	});

	test("rejects a brand that doesn't exist", async (t) => {
		const response = await post(HUE_BRIDGE_PRO, [["v1-brand", "Nobody"]]);
		t.expect(await response.json()).toEqual({ field: "v1-brand" });
	});

	test("rejects a toggle value that isn't true or false", async (t) => {
		const response = await post(HUE_BRIDGE_PRO, [
			["v1-local-operation", "sometimes"],
		]);
		t.expect(await response.json()).toEqual({ field: "v1-local-operation" });
	});

	test("an unchanged local operation isn't proposed", async (t) => {
		// the index has it as true for this device
		t.expect(
			(await post(HUE_BRIDGE_PRO, [["v1-local-operation", "true"]])).status,
		).toBe(400);
	});

	test("rejects an unchanged change set", async (t) => {
		t.expect((await post(HUE_BRIDGE_PRO, [["v1-brand", SIGNIFY]])).status).toBe(
			400,
		);
	});

	test("ignores fields that aren't editable", async (t) => {
		t.expect(
			(
				await post(HUE_BRIDGE_PRO, [
					["photos.0", image()],
					["v1-width-mm", "80"],
				])
			).status,
		).toBe(400);
	});
});
