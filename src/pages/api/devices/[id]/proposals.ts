import type { APIRoute } from "astro";

import {
	proposalMode,
	ProposalPermissionError,
	ProposalSessionError,
	ProposalsUnavailableError,
	submitProposals,
} from "../../../../io/contribution";
import { getDeclarations, getResourceName } from "../../../../io/declaration";
import { getDevice } from "../../../../io/device";
import { getDeviceEditFields } from "../../../../io/proposal";
import {
	GITHUB_COOKIE_TOKEN,
	GitHubSession,
} from "../../../../io/vendor/github/session";
import { deviceMonoMap } from "../../../../types/device";
import { deviceEditFacts } from "../../../../utilities/device-edit";
import { feature } from "../../../../utilities/feature";
import { fieldValue } from "../../../../utilities/field-value";
import { parseList } from "../../../../utilities/list-value";
import { localized } from "../../../../utilities/localized";
import * as presentation from "../../../../utilities/presentation";
import { validateField } from "../../../../validation";
import type { IoProposalChange } from "../../../../io/proposal";
import type { Declaration } from "../../../../types/declaration";

export const prerender = false;

/*
 * submits a change set from the device page's edit mode, one proposal per
 * changed field. multipart form data:
 * - `<field>`: the new value, for the device's editable traits
 * - `source.<field>`: plain text source, optional
 * - `acknowledge.<field>`: `true`, required for fields with an acknowledgement
 * answers `201` with `IoProposalsResponse`, `400` with `{ field }` for the
 * first invalid field, `401` without a session or when GitHub rejects it,
 * `503` when there's no data repository to propose to (never faked in a build),
 * `403` when github doesn't allow the site's github app what it needs,
 * `502` when a pull request couldn't be opened (`IoProposalsResponse` with
 * `failed`, those that were opened are found again on the next submit)
 */

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});

const MAX_SOURCE_LENGTH = 500;

const text = (value: FormDataEntryValue | null): string =>
	typeof value === "string" ? value : "";

const displayValue = async (
	declaration: Declaration,
	value: string,
): Promise<string> => {
	switch (declaration.type) {
		// not a device trait the edit mode offers
		case "photos":
			return value;
		case "picker":
			if (declaration.resource === "none") {
				const option = declaration.options.find(({ id }) => id === value);
				return typeof option !== "undefined" ? localized(option.title) : value;
			}
			// brands and categories are picked by id, a list shows its names in
			// order, the main one first
			if (declaration.multiple === true) {
				const { resource } = declaration;
				return (
					await Promise.all(
						parseList(value).map(
							async (id) => (await getResourceName(resource, id)) ?? id,
						),
					)
				).join(", ");
			}
			return (await getResourceName(declaration.resource, value)) ?? value;
		case "text":
			return value;
		case "toggle":
			return value === "true" || value === "false"
				? presentation.declarationToggle(declaration.id, value).label
				: value;
	}
};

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

	const id = params["id"];
	const result = typeof id !== "undefined" ? await getDevice(id) : undefined;
	if (typeof id === "undefined" || typeof result === "undefined") {
		return json(404, {});
	}

	let form: FormData;
	try {
		form = await request.formData();
	} catch {
		return json(400, {});
	}

	const facts = await deviceEditFacts(deviceMonoMap(result.device));
	const [fields, { declarations }] = await Promise.all([
		getDeviceEditFields(id, facts),
		getDeclarations(),
	]);

	const changes: IoProposalChange[] = [];
	for (const field of fields) {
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
		if (
			declaration.type === "photos" ||
			value === fieldValue(declaration, current)
		) {
			continue;
		}

		const issues = validateField(declaration, value, current, []);
		if (issues.length > 0 || !(await resourceValueExists(declaration, value))) {
			return json(400, { field: field.id });
		}
		if (
			typeof declaration.acknowledgement !== "undefined" &&
			form.get(`acknowledge.${field.id}`) !== "true"
		) {
			return json(400, { field: field.id });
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

	if (changes.length === 0) {
		return json(400, {});
	}

	let submitted: Awaited<ReturnType<typeof submitProposals>>;
	try {
		submitted = await submitProposals({
			deviceId: id,
			token: token.token,
			changes,
			deviceName: facts.name,
			pageUrl: new URL(
				`/devices/${encodeURIComponent(id)}`,
				request.url,
			).toString(),
		});
	} catch (error) {
		if (error instanceof ProposalSessionError) {
			return json(401, {});
		}
		if (error instanceof ProposalsUnavailableError) {
			return json(503, {});
		}
		// the site's github app isn't allowed, not something the user can fix
		if (error instanceof ProposalPermissionError) {
			return json(403, {});
		}
		console.error(error);
		return json(502, {});
	}

	// the edit mode keeps the change set on errors; submitting it again
	// answers with the pull requests already opened, the branches are deterministic
	if (submitted.failed.length > 0) {
		return json(502, submitted);
	}

	return json(201, submitted);
};
