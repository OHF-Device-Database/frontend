import type { APIRoute } from "astro";

import {
	proposalMode,
	ProposalPermissionError,
	ProposalSessionError,
	submitProposals,
} from "../../../../io/contribution";
import { getResourceName, loadDeclarations } from "../../../../io/declaration";
import { entityName, getIndexDevice } from "../../../../io/index-api";
import { getDeviceEditFields } from "../../../../io/proposal";
import {
	GITHUB_COOKIE_TOKEN,
	GitHubSession,
} from "../../../../io/vendor/github/session";
import { displayValue } from "../../../../utilities/display-value";
import { feature } from "../../../../utilities/feature";
import { fieldValue } from "../../../../utilities/field-value";
import { parseList } from "../../../../utilities/list-value";
import { validateField } from "../../../../validation";
import type {
	IndexEntityDevice,
	IndexTraitDefinition,
} from "../../../../io/index-api";
import type {
	IoProposalChange,
	IoProposalsResponse,
} from "../../../../io/proposal";
import type { Declaration } from "../../../../types/declaration";

export const prerender = false;

/*
 * submits a change set from the device page's edit mode, one proposal per
 * changed field. multipart form data:
 * - `<field>`: the new value, for the device's editable traits
 * - `source.<field>`: plain text source, optional
 * answers `201` with `IoProposalsResponse`, `400` with `{ field }` for the
 * first invalid field, `401` without a session or when GitHub rejects it,
 * `413` when the form exceeds 64 KiB,
 * `503` when there's no data repository to propose to (never faked in a build),
 * `403` when github doesn't allow the site's github app what it needs,
 * `502` when the index can't be reached or a pull request couldn't be opened
 * (`IoProposalsResponse` with `failed`)
 */

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});

const MAX_BODY_BYTES = 64 * 1024;
const MAX_SOURCE_LENGTH = 500;

const readForm = async (request: Request): Promise<FormData | Response> => {
	if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
		return json(413, {});
	}
	// Count actual bytes too, since a streamed request may have no length header.
	let size = 0;
	const body = request.body?.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				size += chunk.byteLength;
				if (size > MAX_BODY_BYTES) {
					throw new RangeError("Proposal body too large");
				}
				controller.enqueue(chunk);
			},
		}),
	);
	try {
		return await new Response(body, { headers: request.headers }).formData();
	} catch {
		return json(size > MAX_BODY_BYTES ? 413 : 400, {});
	}
};

const text = (value: FormDataEntryValue | null): string =>
	typeof value === "string" ? value : "";

const resourceValueExists = async (
	declaration: Declaration,
	value: string,
): Promise<boolean> => {
	if (declaration.type !== "picker" || declaration.resource === "none") {
		return true;
	}
	const { resource } = declaration;
	const ids = declaration.multiple === true ? parseList(value) : [value];
	return (
		ids.length > 0 &&
		(await Promise.all(ids.map((id) => getResourceName(resource, id)))).every(
			(name) => typeof name !== "undefined",
		)
	);
};

/** the changed fields, or the first invalid one */
const changesOf = async (
	device: IndexEntityDevice,
	declarations: readonly Declaration[],
	form: FormData,
): Promise<IoProposalChange[] | { invalid: string }> => {
	const changes: IoProposalChange[] = [];
	for (const field of getDeviceEditFields(device)) {
		const declaration = declarations.find(({ id }) => id === field.id);
		if (typeof declaration === "undefined") {
			continue;
		}

		const current = field.value;
		const raw = form.get(field.id);
		// spaces around text aren't a change, nor proposed
		const value = fieldValue(
			declaration,
			typeof raw === "string" ? raw : current,
		);
		if (value === fieldValue(declaration, current)) {
			continue;
		}

		const issues = validateField(declaration, value, current, []);
		if (issues.length > 0 || !(await resourceValueExists(declaration, value))) {
			return { invalid: field.id };
		}

		changes.push({
			field: field.id,
			value,
			display: await displayValue(declaration, value),
			current:
				current === ""
					? ""
					: (field.label ?? (await displayValue(declaration, current))),
			source: text(form.get(`source.${field.id}`))
				.trim()
				.slice(0, MAX_SOURCE_LENGTH),
		});
	}
	return changes;
};

export const POST: APIRoute = async ({ params, request, cookies }) => {
	if (!feature("account")) {
		return json(404, {});
	}
	if (proposalMode() === "unavailable") {
		return json(503, {});
	}

	const token = GitHubSession.token.deserialize(
		cookies.get(GITHUB_COOKIE_TOKEN)?.value,
	);
	if (typeof token === "undefined") {
		return json(401, {});
	}
	// an oauth app's token lists its scopes: pull requests need `public_repo`,
	// signing in again asks for it. a github app's user token lists none, the
	// app's permissions decide and github answers for them
	const scopes = token.scope.split(/[\s,]+/).filter((scope) => scope !== "");
	if (
		scopes.length > 0 &&
		!scopes.some((scope) => ["public_repo", "repo"].includes(scope))
	) {
		return json(401, {});
	}

	const form = await readForm(request);
	if (form instanceof Response) {
		return form;
	}

	// the proposals change the device's traits in the data repository, so it
	// has to be in the index, as the page only offers edit mode then
	const id = params["id"];
	let device: IndexEntityDevice | undefined;
	let traits: IndexTraitDefinition[];
	let changes: IoProposalChange[] | { invalid: string };
	try {
		device =
			typeof id !== "undefined" ? (await getIndexDevice(id))?.body : undefined;
		if (typeof id === "undefined" || typeof device === "undefined") {
			return json(404, {});
		}
		// unlike the page, a submit can't do without the definitions: a failure is a 502
		const loaded = await loadDeclarations();
		traits = loaded.definitions;
		changes = await changesOf(device, loaded.declarations, form);
	} catch (error) {
		console.error(error);
		return json(502, {});
	}
	if ("invalid" in changes) {
		return json(400, { field: changes.invalid });
	}
	if (changes.length === 0) {
		return json(400, {});
	}

	let submitted: IoProposalsResponse;
	try {
		submitted = await submitProposals({
			submissionId:
				request.headers.get("Idempotency-Key") ?? crypto.randomUUID(),
			deviceId: device.id,
			token: token.token,
			changes,
			deviceName: entityName(device),
			pageUrl: new URL(
				`/devices/${encodeURIComponent(device.id)}`,
				request.url,
			).toString(),
			traits,
		});
	} catch (error) {
		if (error instanceof ProposalSessionError) {
			return json(401, {});
		}
		// the site's github app isn't allowed, not something the user can fix
		if (error instanceof ProposalPermissionError) {
			return json(403, {});
		}
		console.error(error);
		return json(502, {});
	}

	// the edit mode keeps the failed fields, submitting again retries only them
	if (submitted.failed.length > 0) {
		return json(502, submitted);
	}

	return json(201, submitted);
};
