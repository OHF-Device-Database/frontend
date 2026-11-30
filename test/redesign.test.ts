import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { describe, expect, test } from "vitest";
import type { AstroComponentFactory } from "astro/runtime/server/index.js";

import LayoutModule from "../src/layouts/Layout.astro";

import { FEATURE_COOKIE } from "../src/utilities/feature";
import { scopeFeature } from "../src/utilities/scope";

// typescript-eslint can't resolve `.astro` imports
const Layout = LayoutModule as unknown as AstroComponentFactory;

/** stand in for `Astro.cookies`, as the feature middleware provides it */
const jar = (value?: string) => ({
	get: (key: string) =>
		key === FEATURE_COOKIE && typeof value !== "undefined"
			? { value }
			: undefined,
});

const render = async (
	component: AstroComponentFactory,
	cookie?: string,
	props: Record<string, unknown> = {},
) => {
	const container = await AstroContainer.create();

	return scopeFeature.run(jar(cookie), () =>
		container.renderToString(component, { props }),
	);
};

describe("layout", () => {
	test("is in the old design without a cookie", async (t) => {
		const html = await render(Layout);

		t.expect(html).toContain('data-feature-redesign="off"');
		t.expect(html).toContain(
			'data-astro-transition-persist="app-styles-legacy"',
		);
		t.expect(html).not.toContain("app-styles-redesign");
		// the old header and footer
		t.expect(html).toContain('class="preview-banner"');
		t.expect(html).toContain("appfoot-legal-inline");
		t.expect(html).not.toContain("data-theme-switch");
	});

	test.each(["account", "unknown", ""])(
		"stays in the old design with only %j on",
		async (cookie) => {
			const html = await render(Layout, cookie);

			expect(html).toContain("app-styles-legacy");
			expect(html).not.toContain("app-styles-redesign");
		},
	);

	test.each(["redesign", "account|redesign"])(
		"is in the new design with %j on",
		async (cookie) => {
			const html = await render(Layout, cookie);

			expect(html).toContain('data-feature-redesign="on"');
			expect(html).toContain(
				'data-astro-transition-persist="app-styles-redesign"',
			);
			expect(html).not.toContain("app-styles-legacy");
			expect(html).toContain("data-theme-switch");
			expect(html).not.toContain('class="preview-banner"');
		},
	);

	test("adds the ohf styles to the old design for new design pages", async (t) => {
		t.expect(await render(Layout, undefined, { ohf: true })).toContain(
			"app-styles-ohf",
		);
		t.expect(await render(Layout)).not.toContain("app-styles-ohf");
		// already part of the redesign's stylesheet
		t.expect(await render(Layout, "redesign", { ohf: true })).not.toContain(
			"app-styles-ohf",
		);
	});
});

describe("debug clear cache", () => {
	test("clears the browser cache after the debug menu changed a flag", async (t) => {
		const { POST } = await import("../src/pages/debug/clear-cache");
		const response = await POST({} as Parameters<typeof POST>[0]);

		t.expect(response.status).toBe(204);
		t.expect(response.headers.get("clear-site-data")).toBe('"cache"');
		t.expect(response.headers.get("cache-control")).toBe("no-store");
	});
});
