import { hash } from "node:crypto";

import { DATA_REPOSITORY } from "astro:env/server";

import { parseList } from "../utilities/list-value";
import { traitResource } from "./index-api";
import { dataTranslation } from "./language";
import {
	GitHubApiError,
	GitHubContribution,
	parseRepository,
} from "./vendor/github/contribution";
import type { IndexTraitDefinition } from "./index-api";
import type {
	IoProposalChange,
	IoProposalsResponse,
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
 * unset, nothing leaves the server: the links are made up under `astro dev`,
 * otherwise proposals are unavailable. a build never fakes a successful submit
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
	return import.meta.env.DEV ? "mock" : "unavailable";
};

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

const typed = (definition: IndexTraitDefinition, value: string): unknown =>
	definition.type === "toggle" ? value === "true" : value;

/**
 * the file a trait's new value is written to, in the repository's layout
 * (its README): `<trait>.json` with `{ value, source }`, or `{ link, source }`
 * for entities; a list (`pattern.multiple`) holds `values` or `links` in
 * order, written whole from the comma-joined value (utilities/list-value)
 */
export const traitFile = (
	definition: IndexTraitDefinition,
	deviceId: string,
	value: string,
	source: TraitSource,
): GitHubFile => {
	const linkedKind = LINKED_ENTITIES[traitResource(definition) ?? ""];
	const one = (target: string): unknown =>
		typeof linkedKind !== "undefined"
			? `entity:${linkedKind}:${target}`
			: typed(definition, target);
	const multiple = definition.pattern?.["multiple"] === true;
	const key = `${typeof linkedKind !== "undefined" ? "link" : "value"}${multiple ? "s" : ""}`;
	return {
		path: `${deviceDirectory(deviceId)}/${definition.id}.json`,
		content: fileContent({
			[key]: multiple ? parseList(value).map(one) : one(value),
			source,
		}),
	};
};

/** Unchanged fields keep their branch across retries, even after partial success. */
const branchName = (
	submissionId: string,
	deviceId: string,
	change: IoProposalChange,
) => {
	const key = JSON.stringify([
		submissionId,
		deviceId,
		change.field,
		change.value,
		change.source,
	]);
	return `${deviceId.slice(0, 8)}-${change.field}-${hash("sha256", key).slice(0, 24)}`;
};

const label = (definition: IndexTraitDefinition): string =>
	dataTranslation(definition.translations)?.label ?? definition.id;

export const pullRequestDraft = (params: {
	submissionId: string;
	definition: IndexTraitDefinition;
	deviceId: string;
	deviceName: string;
	change: IoProposalChange;
	pageUrl?: string | undefined;
}): GitHubPullRequestDraft => {
	const { definition, deviceId, deviceName, change, pageUrl } = params;
	const title = `Change ${label(definition).toLowerCase()} of ${deviceName}`;
	const body = [
		`Proposed on the device page${typeof pageUrl !== "undefined" ? `: ${pageUrl}` : "."}`,
		`${label(definition)}: ${change.current || "(not set)"} → ${change.display}`,
		...(change.source !== "" ? [`Source: ${change.source}`] : []),
	].join("\n\n");

	return {
		branch: branchName(params.submissionId, deviceId, change),
		title,
		body,
		message: title,
		file: traitFile(
			definition,
			deviceId,
			change.value,
			traitSource(change.source),
		),
	};
};

type SubmitOptions = {
	/** `owner/name`, `DATA_REPOSITORY` when not given */
	repository?: string;
	/** for tests */
	github?: Pick<GitHubContributionOptions, "fetch" | "wait">;
};

/** a session github rejects fails the whole submit, the user has to act */
const rejected = (error: unknown): Error | undefined => {
	if (
		!(error instanceof GitHubApiError) ||
		!(error.session || error.permission)
	) {
		return undefined;
	}
	warnSession(error);
	return error.permission
		? new ProposalPermissionError()
		: new ProposalSessionError();
};

/**
 * one pull request per change, opened side by side once the fork is ready. a
 * change that fails is reported in `failed` while the others go through; a
 * session GitHub rejects fails the whole submit with {@link ProposalSessionError}.
 * without a data repository the links are made up, see {@link proposalMode}.
 * `traits` are the definitions the changes were validated with
 */
export const submitProposals = async (
	{
		submissionId,
		deviceId,
		token,
		changes,
		deviceName,
		pageUrl,
		traits,
	}: IoProposalSubmission & { traits: readonly IndexTraitDefinition[] },
	options: SubmitOptions = {},
): Promise<IoProposalsResponse> => {
	const repository = parseRepository(options.repository ?? DATA_REPOSITORY);
	const github =
		typeof repository !== "undefined"
			? new GitHubContribution({
					token,
					upstream: repository,
					...options.github,
				})
			: undefined;

	const drafts = changes.flatMap((change) => {
		const definition = traits.find(({ id }) => id === change.field);
		return typeof definition !== "undefined"
			? [
					{
						change,
						draft: pullRequestDraft({
							submissionId,
							definition,
							deviceId,
							deviceName,
							change,
							pageUrl,
						}),
					},
				]
			: [];
	});

	try {
		await github?.prepare();
	} catch (error) {
		throw rejected(error) ?? error;
	}

	const opened = await Promise.all(
		drafts.map(({ change, draft }) =>
			(typeof github !== "undefined"
				? github.open(draft)
				: Promise.resolve(
						`https://example.com/mock-pull-request/${draft.branch}`,
					)
			).then(
				(url) => ({ change, url }),
				(error: unknown) => ({ change, error }),
			),
		),
	);

	const result: IoProposalsResponse = { proposals: [], failed: [] };
	for (const outcome of opened) {
		const { change } = outcome;
		if ("url" in outcome) {
			result.proposals.push({
				field: change.field,
				value: change.display,
				url: outcome.url,
			});
			continue;
		}
		const error = rejected(outcome.error);
		if (
			typeof error !== "undefined" &&
			!opened.some((candidate) => "url" in candidate)
		) {
			throw error;
		}
		console.error(outcome.error);
		result.failed.push(change.field);
	}

	return result;
};
