import { DATA_REPOSITORY, PROPOSALS_MOCK } from "astro:env/server";

import { parseList } from "../utilities/list-value";
import {
	entityName,
	getIndexDevice,
	getIndexTraits,
	traitResource,
} from "./index-api";
import { DATA_LANGUAGE, dataTranslation } from "./language";
import {
	GitHubApiError,
	GitHubContribution,
	parseRepository,
} from "./vendor/github/contribution";
import type { IndexTraitDefinition } from "./index-api";
import type {
	IoProposal,
	IoProposalChange,
	IoProposalSubmission,
} from "./proposal";
import type {
	GitHubContributionOptions,
	GitHubFile,
	GitHubPullRequestDraft,
} from "./vendor/github/contribution";

/*
 * turns an edit mode change set into one pull request per changed trait
 * against the data repository (`DATA_REPOSITORY`), server only. while that's
 * unset, nothing leaves the server: the links are made up under `astro dev` or
 * with `PROPOSALS_MOCK`, otherwise proposals are unavailable. a build never
 * fakes a successful submit
 */

/** how proposals are opened: on github, made up, or not at all */
export type ProposalMode = "github" | "mock" | "unavailable";

export const proposalMode = (repository = DATA_REPOSITORY): ProposalMode => {
	if (typeof parseRepository(repository) !== "undefined") {
		return "github";
	}
	// a repository that doesn't parse is a misconfiguration, not a wish for mocks
	if (repository.trim() !== "") {
		return "unavailable";
	}
	return import.meta.env.DEV || PROPOSALS_MOCK ? "mock" : "unavailable";
};

/** no data repository to open pull requests against, see {@link proposalMode} */
export class ProposalsUnavailableError extends Error {
	constructor() {
		super("proposals unavailable");
		Object.setPrototypeOf(this, ProposalsUnavailableError.prototype);
	}
}

/** the contributor's session can't open pull requests, signing in again helps */
export class ProposalSessionError extends Error {
	constructor() {
		super("github session rejected");
		Object.setPrototypeOf(this, ProposalSessionError.prototype);
	}
}

// what github said when it turned the contributor away, for the server log:
// the request and github's message, never the token
const warnSession = (error: GitHubApiError): void => {
	let message = "";
	try {
		const body: unknown = JSON.parse(error.received ?? "");
		if (
			typeof body === "object" &&
			body !== null &&
			"message" in body &&
			typeof body.message === "string"
		) {
			message = body.message;
		}
	} catch {
		// not json, the status says enough
	}
	console.warn(`${error.message}${message !== "" ? `: ${message}` : ""}`);
};

/**
 * github turned the request away for the site's github app: it lacks a
 * permission or isn't installed on the repository, see the README
 */
export class ProposalPermissionError extends Error {
	constructor() {
		super("github app not allowed");
		Object.setPrototypeOf(this, ProposalPermissionError.prototype);
	}
}

/** `source` of a trait file written from the website */
export type TraitSource = { kind: "community"; url?: string };

/** a contributor's source becomes the file's `url` when it's one, it's in the pull request either way */
export const traitSource = (source: string): TraitSource => {
	try {
		const url = new URL(source.trim());
		if (url.protocol === "https:" || url.protocol === "http:") {
			return { kind: "community", url: url.toString() };
		}
	} catch {
		// plain text
	}
	return { kind: "community" };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `entities/devices/<id[0:2]>/<id[2:4]>/<id>`, device ids are uuids */
export const deviceDirectory = (deviceId: string): string => {
	if (!UUID.test(deviceId)) {
		throw new Error(`not a device id <${deviceId}>`);
	}
	return `entities/devices/${deviceId.slice(0, 2)}/${deviceId.slice(2, 4)}/${deviceId}`;
};

const LINKED_ENTITIES: Record<string, string> = {
	"entity-brand": "brand",
	"entity-category": "category",
	"entity-device": "device",
};

const fileContent = (value: object): string =>
	`${JSON.stringify(value, null, 2)}\n`;

const typed = (definition: IndexTraitDefinition, value: string): unknown => {
	switch (definition.type) {
		case "toggle":
			return value === "true";
		case "number":
			return Number(value);
		default:
			return value;
	}
};

/**
 * the files a trait's new value is written to, in the repository's layout
 * (its README): `<trait>.json` with `{ value, source }`, or `{ link, source }`
 * for entities; a list (`pattern.multiple`) is one `<trait>.json` holding
 * `values` or `links` in order, written whole from the comma-joined value
 * (utilities/list-value); translated traits are folders of `<language>.json`
 */
export const traitFiles = (
	definition: IndexTraitDefinition,
	deviceId: string,
	value: string,
	source: TraitSource,
): GitHubFile[] => {
	const dir = `${deviceDirectory(deviceId)}/${definition.id}`;
	const linkedKind = LINKED_ENTITIES[traitResource(definition) ?? ""];
	const link = (target: string) => `entity:${linkedKind}:${target}`;
	const item = (target: string) =>
		fileContent(
			typeof linkedKind !== "undefined"
				? { link: link(target), source }
				: { value: typed(definition, target), source },
		);

	if (definition.pattern?.["multiple"] === true) {
		const items = parseList(value);
		return [
			{
				path: `${dir}.json`,
				content: fileContent(
					typeof linkedKind !== "undefined"
						? { links: items.map(link), source }
						: {
								values: items.map((target) => typed(definition, target)),
								source,
							},
				),
			},
		];
	}
	if (definition["translated"] === true) {
		return [{ path: `${dir}/${DATA_LANGUAGE}.json`, content: item(value) }];
	}
	return [{ path: `${dir}.json`, content: item(value) }];
};

const hash = async (value: string): Promise<string> =>
	Array.from(
		new Uint8Array(
			await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
		),
		(byte) => byte.toString(16).padStart(2, "0"),
	)
		.join("")
		.slice(0, 8);

/**
 * `<device id prefix>-<trait>-<content hash>`: the same change maps to the
 * same branch, so proposing it twice finds the open pull request
 */
export const branchName = async (
	deviceId: string,
	trait: string,
	files: readonly GitHubFile[],
): Promise<string> =>
	`${deviceId.slice(0, 8)}-${trait}-${await hash(
		JSON.stringify([deviceId, trait, files]),
	)}`;

const label = (definition: IndexTraitDefinition): string =>
	dataTranslation(definition.translations)?.label ?? definition.id;

export const pullRequestDraft = async (params: {
	definition: IndexTraitDefinition;
	deviceId: string;
	deviceName: string;
	change: IoProposalChange;
	files: readonly GitHubFile[];
	pageUrl?: string | undefined;
}): Promise<GitHubPullRequestDraft> => {
	const { definition, deviceId, deviceName, change, files, pageUrl } = params;
	const title = `Change ${label(definition).toLowerCase()} of ${deviceName}`;
	const body = [
		`Proposed on the device page${typeof pageUrl !== "undefined" ? `: ${pageUrl}` : "."}`,
		`${label(definition)}: ${change.current || "(not set)"} → ${change.display}`,
		...(change.source !== "" ? [`Source: ${change.source}`] : []),
	].join("\n\n");

	return {
		branch: await branchName(deviceId, definition.id, files),
		title,
		body,
		message: title,
		files,
	};
};

export type ProposalResult = { proposals: IoProposal[]; failed: string[] };

type SubmitOptions = {
	/** `owner/name`, `DATA_REPOSITORY` when not given */
	repository?: string;
	/** for tests */
	github?: Pick<GitHubContributionOptions, "fetch" | "wait">;
};

/**
 * one pull request per change, opened side by side once the fork is ready. a
 * change that fails is reported in `failed` while the others go through; a
 * session GitHub rejects fails the whole submit with {@link ProposalSessionError}
 */
export const submitProposals = async (
	{ deviceId, token, changes, deviceName, pageUrl }: IoProposalSubmission,
	options: SubmitOptions = {},
): Promise<ProposalResult> => {
	const mode = proposalMode(options.repository ?? DATA_REPOSITORY);
	if (mode === "unavailable") {
		throw new ProposalsUnavailableError();
	}
	const [traits, device] = await Promise.all([
		getIndexTraits("device").then(({ traits }) => traits),
		getIndexDevice(deviceId),
	]);
	const name =
		typeof device !== "undefined"
			? entityName(device.body)
			: (deviceName ?? deviceId);

	const repository = parseRepository(options.repository ?? DATA_REPOSITORY);
	// a device the index doesn't know isn't in the repository either, writing
	// its traits would add a device of one trait
	if (typeof repository !== "undefined" && typeof device === "undefined") {
		return { proposals: [], failed: changes.map(({ field }) => field) };
	}
	const github =
		typeof repository !== "undefined"
			? new GitHubContribution({
					token,
					upstream: repository,
					...options.github,
				})
			: undefined;

	const drafts = await Promise.all(
		changes.map(async (change) => {
			const definition = traits.find(({ id }) => id === change.field);
			if (typeof definition === "undefined") {
				return { change, draft: undefined };
			}
			const files = traitFiles(
				definition,
				deviceId,
				change.value,
				traitSource(change.source),
			);
			return {
				change,
				draft: await pullRequestDraft({
					definition,
					deviceId,
					deviceName: name,
					change,
					files,
					pageUrl,
				}),
			};
		}),
	);

	try {
		await github?.prepare();
	} catch (error) {
		if (
			error instanceof GitHubApiError &&
			(error.session || error.permission)
		) {
			warnSession(error);
			throw error.permission
				? new ProposalPermissionError()
				: new ProposalSessionError();
		}
		throw error;
	}

	const opened = await Promise.allSettled(
		drafts.map(({ draft }) =>
			typeof draft === "undefined"
				? Promise.reject(new Error("no definition"))
				: typeof github !== "undefined"
					? github.open(draft)
					: Promise.resolve(
							`https://example.com/mock-pull-request/${draft.branch}`,
						),
		),
	);

	const result: ProposalResult = { proposals: [], failed: [] };
	for (const [index, outcome] of opened.entries()) {
		const { change } = drafts[index] ?? {};
		if (typeof change === "undefined") {
			continue;
		}
		if (outcome.status === "fulfilled") {
			result.proposals.push({
				field: change.field,
				value: change.display,
				url: outcome.value,
			});
			continue;
		}
		if (
			outcome.reason instanceof GitHubApiError &&
			(outcome.reason.session || outcome.reason.permission)
		) {
			warnSession(outcome.reason);
			throw outcome.reason.permission
				? new ProposalPermissionError()
				: new ProposalSessionError();
		}
		console.error(outcome.reason);
		result.failed.push(change.field);
	}

	return result;
};
