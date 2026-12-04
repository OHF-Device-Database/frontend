import { z } from "astro/zod";

/*
 * opens pull requests against a repository as the signed-in user, through
 * a fork of it: fork (once), branch off the upstream default branch, write
 * the files, open the pull request. needs the `public_repo` scope
 *
 * https://docs.github.com/en/rest/repos/forks
 * https://docs.github.com/en/rest/git/refs
 * https://docs.github.com/en/rest/repos/contents
 * https://docs.github.com/en/rest/pulls/pulls
 */

const API_ENDPOINT = "https://api.github.com";
const USER_AGENT = "device-database-frontend";
const API_VERSION = "2022-11-28";
const REQUEST_TIMEOUT_MS = 10_000;

/** a fresh fork takes a moment before refs can be created in it */
const FORK_READY_ATTEMPTS = 5;
const FORK_READY_DELAY_MS = 1000;

export type GitHubRepository = { owner: string; name: string };

/** `owner/name`, `undefined` for anything else */
export const parseRepository = (
	value: string | undefined,
): GitHubRepository | undefined => {
	const groups = value
		?.trim()
		.match(/^(?<owner>[\w.-]+)\/(?<name>[\w.-]+)$/)?.groups;
	return groups?.["owner"] && groups["name"]
		? { owner: groups["owner"], name: groups["name"] }
		: undefined;
};

export class GitHubApiError extends Error {
	constructor(
		public method: string,
		public path: string,
		public status: number,
		public received?: string | undefined,
	) {
		super(`github answered <${status}> to ${method} ${path}`);
		Object.setPrototypeOf(this, GitHubApiError.prototype);
	}

	/** the token is gone, signing in again helps */
	get session(): boolean {
		return this.status === 401;
	}

	/**
	 * a github app's user token may not do this: the app lacks the permission
	 * or isn't installed where it's needed. signing in again doesn't help
	 */
	get permission(): boolean {
		return (
			this.status === 403 &&
			/not accessible by integration/i.test(this.received ?? "")
		);
	}
}

export type GitHubFile = {
	/** from the repository root */
	path: string;
	content: string;
};

export type GitHubPullRequestDraft = {
	/** in the fork, reused when the same change is proposed again */
	branch: string;
	title: string;
	body: string;
	/** commit message */
	message: string;
	files: readonly GitHubFile[];
};

export type GitHubContributionOptions = {
	token: string;
	upstream: GitHubRepository;
	fetch?: typeof fetch;
	/** between fork readiness checks, replaceable in tests */
	wait?: (ms: number) => Promise<void>;
};

const Repository = z.object({
	name: z.string(),
	owner: z.object({ login: z.string() }),
	default_branch: z.string(),
});
const Ref = z.object({ object: z.object({ sha: z.string() }) });
const Content = z.object({ sha: z.string() });
const PullRequest = z.object({ html_url: z.url() });

const path = (...segments: string[]) =>
	segments.map((segment) => encodeURIComponent(segment)).join("/");

const filePath = (value: string) =>
	value.split("/").map(encodeURIComponent).join("/");

const base64 = (value: string): string =>
	btoa(
		Array.from(new TextEncoder().encode(value), (byte) =>
			String.fromCodePoint(byte),
		).join(""),
	);

export class GitHubContribution {
	private readonly _fetch: typeof fetch;
	private readonly _wait: (ms: number) => Promise<void>;
	private _prepared:
		| Promise<{
				login: string;
				fork: GitHubRepository;
				base: { branch: string; sha: string };
		  }>
		| undefined;

	constructor(private readonly options: GitHubContributionOptions) {
		this._fetch = options.fetch ?? fetch;
		this._wait =
			options.wait ??
			((ms) =>
				new Promise((resolve) => {
					setTimeout(resolve, ms);
				}));
	}

	private async _request(
		method: string,
		resource: string,
		body?: unknown,
	): Promise<{ status: number; json: unknown }> {
		const response = await this._fetch(`${API_ENDPOINT}/${resource}`, {
			method,
			headers: {
				accept: "application/vnd.github+json",
				authorization: `Bearer ${this.options.token}`,
				"user-agent": USER_AGENT,
				"x-github-api-version": API_VERSION,
				...(typeof body !== "undefined"
					? { "content-type": "application/json" }
					: {}),
			},
			body: typeof body !== "undefined" ? JSON.stringify(body) : null,
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
		const text = await response.text();
		if (!response.ok) {
			throw new GitHubApiError(method, resource, response.status, text);
		}

		return { status: response.status, json: text ? JSON.parse(text) : null };
	}

	private _repo(repository: GitHubRepository, ...rest: string[]): string {
		return `repos/${path(repository.owner, repository.name)}${rest.length > 0 ? `/${rest.join("/")}` : ""}`;
	}

	/** forks once per instance, the fork is reused when it exists */
	prepare() {
		this._prepared ??= (async () => {
			const { upstream } = this.options;
			const repository = Repository.parse(
				(await this._request("GET", this._repo(upstream))).json,
			);
			// answers with the existing fork when there is one. a token without
			// `public_repo` gets 403 or 404 here, signing in again grants it
			const fork = Repository.parse(
				(
					await this._request("POST", this._repo(upstream, "forks"), {
						default_branch_only: true,
					}).catch((error: unknown) => {
						if (
							error instanceof GitHubApiError &&
							!error.permission &&
							(error.status === 403 || error.status === 404)
						) {
							throw new GitHubApiError(
								error.method,
								error.path,
								401,
								error.received,
							);
						}
						throw error;
					})
				).json,
			);
			const head = Ref.parse(
				(
					await this._request(
						"GET",
						this._repo(
							upstream,
							"git/ref/heads",
							filePath(repository.default_branch),
						),
					)
				).json,
			);

			return {
				login: fork.owner.login,
				fork: { owner: fork.owner.login, name: fork.name },
				base: { branch: repository.default_branch, sha: head.object.sha },
			};
		})().catch((error: unknown) => {
			this._prepared = undefined;
			throw error;
		});

		return this._prepared;
	}

	private async _existingPullRequest(
		login: string,
		branch: string,
	): Promise<string | undefined> {
		const query = new URLSearchParams({
			head: `${login}:${branch}`,
			state: "open",
		});
		const { json } = await this._request(
			"GET",
			`${this._repo(this.options.upstream, "pulls")}?${query}`,
		);
		return z.array(PullRequest).parse(json)[0]?.html_url;
	}

	/** points the branch at the upstream head, `false` when it already exists */
	private async _createBranch(
		fork: GitHubRepository,
		branch: string,
		base: { branch: string; sha: string },
	): Promise<boolean> {
		const { sha } = base;
		let synced = false;
		for (let attempt = 1; ; attempt++) {
			try {
				await this._request("POST", this._repo(fork, "git/refs"), {
					ref: `refs/heads/${branch}`,
					sha,
				});
				return true;
			} catch (error) {
				if (!(error instanceof GitHubApiError)) {
					throw error;
				}
				if (
					error.status === 422 &&
					/already exists/i.test(error.received ?? "")
				) {
					return false;
				}
				// an older fork may not have the upstream head yet
				if (error.status === 422 && !synced) {
					synced = true;
					await this._request("POST", this._repo(fork, "merge-upstream"), {
						branch: base.branch,
					});
					continue;
				}
				// the fork is still being created
				if (
					(error.status === 404 || error.status === 409) &&
					attempt < FORK_READY_ATTEMPTS
				) {
					await this._wait(FORK_READY_DELAY_MS * attempt);
					continue;
				}
				throw error;
			}
		}
	}

	private async _writeFile(
		fork: GitHubRepository,
		branch: string,
		file: GitHubFile,
		message: string,
	): Promise<void> {
		const resource = this._repo(fork, "contents", filePath(file.path));
		let sha: string | undefined;
		try {
			const { json } = await this._request(
				"GET",
				`${resource}?${new URLSearchParams({ ref: branch })}`,
			);
			sha = Content.parse(json).sha;
		} catch (error) {
			if (!(error instanceof GitHubApiError && error.status === 404)) {
				throw error;
			}
		}

		await this._request("PUT", resource, {
			message,
			content: base64(file.content),
			branch,
			...(typeof sha !== "undefined" ? { sha } : {}),
		});
	}

	/** the pull request's url; proposing the same change again answers with the open one */
	async open(draft: GitHubPullRequestDraft): Promise<string> {
		const { login, fork, base } = await this.prepare();

		const created = await this._createBranch(fork, draft.branch, base);
		if (!created) {
			const existing = await this._existingPullRequest(login, draft.branch);
			if (typeof existing !== "undefined") {
				return existing;
			}
			// left over from an attempt that didn't get to the pull request
			await this._request(
				"PATCH",
				this._repo(fork, "git/refs/heads", filePath(draft.branch)),
				{ sha: base.sha, force: true },
			);
		}

		for (const file of draft.files) {
			await this._writeFile(fork, draft.branch, file, draft.message);
		}

		try {
			const { json } = await this._request(
				"POST",
				this._repo(this.options.upstream, "pulls"),
				{
					title: draft.title,
					body: draft.body,
					head: `${login}:${draft.branch}`,
					base: base.branch,
					maintainer_can_modify: true,
				},
			);
			return PullRequest.parse(json).html_url;
		} catch (error) {
			if (error instanceof GitHubApiError && error.status === 422) {
				const existing = await this._existingPullRequest(login, draft.branch);
				if (typeof existing !== "undefined") {
					return existing;
				}
			}
			throw error;
		}
	}
}
