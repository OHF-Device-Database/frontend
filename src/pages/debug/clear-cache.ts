import type { APIRoute } from "astro";

import { SESSION_CHANGE_HEADERS } from "../../io/oauth";

export const prerender = false;

/** called by the debug menu after it changed the feature cookie */
export const POST: APIRoute = () =>
	new Response(null, {
		status: 204,
		headers: { "cache-control": "no-store", ...SESSION_CHANGE_HEADERS },
	});
