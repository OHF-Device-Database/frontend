import { INDEX_API_MOCK } from "astro:env/server";
import type { APIRoute } from "astro";

export const prerender = false;

/**
 * the mocked index api for the browser while `INDEX_API_MOCK` is on, gone
 * once the real one is used
 */
export const GET: APIRoute = async ({ request }) => {
	if (!INDEX_API_MOCK) {
		return new Response("not found", { status: 404 });
	}

	const { mockIndexResponse } = await import("../../../../io/mock/index-api");
	return mockIndexResponse(new URL(request.url));
};
