import type { APIRoute } from "astro";

import { SESSION_CHANGE_HEADERS } from "../../../io/oauth";
import { GitHubOAuth } from "../../../io/vendor/github/oauth";

export const prerender = false;

export const POST: APIRoute = ({ cookies }) => {
	// Revoking the last token can make GitHub ask for consent again.
	GitHubOAuth.session.clear(cookies);

	return new Response(null, {
		status: 204,
		headers: { "cache-control": "no-store", ...SESSION_CHANGE_HEADERS },
	});
};
