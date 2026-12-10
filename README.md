# Astro Starter Kit: Minimal

```sh
npm create astro@latest -- --template minimal
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
├── src/
│   └── pages/
│       └── index.astro
└── package.json
```

Astro looks for `.astro` or `.md` files in the `src/pages/` directory. Each page is exposed as a route based on its file name.

There's nothing special about `src/components/`, but that's where we like to put any Astro/React/Vue/Svelte/Preact components.

Any static assets, like images, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                    | Action                                                                    |
| :------------------------- | :------------------------------------------------------------------------ |
| `pnpm install`             | Installs dependencies                                                     |
| `pnpm run dev`             | Starts local dev server at `localhost:4321`                               |
| `pnpm run build`           | Build your production site to `./dist/`                                   |
| `pnpm run preview`         | ⚠️ Not supported with the Netlify adapter — use `netlify dev` (see below) |
| `pnpm run astro ...`       | Run CLI commands like `astro add`, `astro check`                          |
| `pnpm run astro -- --help` | Get help using the Astro CLI                                              |

## ⚙️ Configuration

The pages are **server-rendered**: the device API, query parameters and the feature flags in the `device-database.features` cookie (the redesign is behind the `redesign` flag, see `src/legacy/README.md`; the device page is in the new design either way) all change what a page shows. It reads these env vars:

| Variable                     | Required | Default                 | Description                                                                                                                                                 |
| :--------------------------- | :------- | :---------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_AUTHORITY`              | No       | `http://localhost:3000` | Base URL of the device API. The app fetches `/api/unstable/derived/devices` and the index API (`/api/unstable/index/*`) from here, server-side.             |
| `CSR_API_AUTHORITY`          | No       | `http://localhost:3000` | Base URL of the device API for client-side fetches (search box, filters, the edit mode's index requests). Served to the browser by `/config.js` at runtime. |
| `NOINDEX`                    | No       | `true`                  | Adds `noindex` for preview deploys. Set to `false` for a real production deploy.                                                                            |
| `GITHUB_OAUTH_CLIENT_ID`     | No       | _(unset)_               | Client identifier of the GitHub OAuth app behind `/vendor/github/authorize`. While unset, the routes answer `503`.                                          |
| `GITHUB_OAUTH_CLIENT_SECRET` | No       | _(unset)_               | Client secret for the token exchange. Never leaves the server.                                                                                              |
| `DATA_REPOSITORY`            | No       | _(unset)_               | `owner/name` of the data repository edit proposals open pull requests against. While unset, the Edit button isn't offered.                                  |
| `PROPOSALS_MOCK`             | No       | `false`                 | While `DATA_REPOSITORY` is unset, gives proposals made-up links instead. Always on under `astro dev`.                                                       |

### Edit mode

The device page's **Edit** button (behind the `account` flag, for signed-in users) swaps the page's summary for an in-page editor of the v1 traits: name, brand, primary category and local operation. Photos, open proposals and keeping proposals after a reload are out of scope for now.

- **Fields** come from the index API (`src/io/index-api.ts`): the trait definitions (`v1-name`, `v1-brand`, `v1-categories`, `v1-local-operation`) give the field types, labels and placeholders, the device's traits the current values (`src/io/proposal.ts`). What a picker picks from is read off its options: references of kind `entity-brand` or `entity-category` make it a brand or category picker (`traitResource`).
- **Local operation** (`v1-local-operation`) is a toggle: `true` works over the local network, `false` needs the manufacturer's cloud. The edit mode shows it as a compact select with the two states, and the page's local connection badge and card read it too (`src/utilities/local-operation.ts`). A device without a value shows as unknown; one the index doesn't know, or an index that doesn't answer within 1.5 s, falls back to the reported connectivity. The words, icons and colours of the two states are the site's own (`declarationToggle` in `src/utilities/presentation`, `src/styles/device-edit.css`).
- **Brand** is searched in the index as you type (`?term=`), categories are loaded once and filtered in the browser.
- **Submitting** shows a summary with an optional source per change, then opens one pull request per changed trait as the signed-in user (`src/io/contribution.ts`): it forks `DATA_REPOSITORY`, branches off its default branch as `<device id prefix>-<trait>-<random>`, writes the trait file in the data repository's layout (`<trait>.json`; a list such as `v1-categories` is one file of `links` in order, the main one first) with `source: { kind: "community" }` (an http(s) source is kept as its `url`, any source goes in the pull request body) and opens the pull request against the upstream. Sign-in asks for the `public_repo` scope for this. While `DATA_REPOSITORY` is unset, nothing goes to GitHub: under `astro dev` (or with `PROPOSALS_MOCK=true`) the pull requests get made-up links; anywhere else proposals are unavailable, so the page doesn't offer the Edit button and the submit route answers `503`. A build never fakes a successful submit.
- **A partly failed submit** answers `502` with the pull requests that were opened and the traits that failed. The editor lists the opened ones with their links and keeps only the failed fields, to submit again. Each submit opens new pull requests, proposing the same change twice opens two.
- **Languages**: the index sends every translation of a trait's label, description, placeholder and options. The page shows the one for its locale, else for the locale's bare language, else English: `pt-BR`, then `pt`, then `en`. The data names languages by canonical BCP 47 tag (`translations/en.json`), like the site's locales; `src/io/language.ts` is the one place that knows.
- **`/edit-playground`** shows every field type with the example declarations in `src/io/mock/declarations.json`, not the device traits.

To open edit mode locally without signing in, set the cookies `github-user=<anything>` and `device-database.features=account` on `localhost:4321`, open a device page and press **Edit**.

### GitHub sign-in

The sign-in app can be an OAuth app or a GitHub App. An OAuth app's token needs the `public_repo` scope, which sign-in asks for, and then works on any public repository. A GitHub App's user token has no scopes: what it may do depends on the app's permissions and where it's installed. To fork and open pull requests it needs the repository permissions Administration, Contents and Pull requests (read and write), and GitHub only lets it fork when the app is installed on the contributor's account with access to all repositories, and on `DATA_REPOSITORY`. Without that, GitHub answers "Resource not accessible by integration" and the editor says GitHub didn't allow the pull requests; the server logs GitHub's message.

Early access: outside `astro dev`, only active members of the GitHub team `OHF-Device-Database/testing-contributions-early-access` can sign in (`earlyAccessTeam` in `src/io/vendor/github/oauth.ts`), anyone else is sent back to the page they came from, where a dialog (`EarlyAccessDialog`) says so and links the sign-up form. Sign-in asks GitHub as the user, so a GitHub App needs the organization permission Members (read) and must be installed on that organization; an OAuth app is asked for the `read:org` scope on top and must be allowed by the organization. Without them the sign-in fails with `team_lookup_failed`.

`/vendor/github/authorize` and `/vendor/github/callback` (register as OAuth callback url) enable token exchange, other routes in `/vendor/github` are required because they act on http-only cookies.

| Cookie           | Lifetime                              | HTTP only | Holds                         | Path             |
| :--------------- | :------------------------------------ | :-------- | :---------------------------- | :--------------- |
| `github-user`    | 400 days (browser max)                | no        | the account name, for display | /                |
| `github-token`   | the token's `expires_in`              | no        | access token and scope        | /                |
| `github-refresh` | whatever github reports or six months | yes       | the refresh token             | `/vendor/github` |

Create a `.env` for local runs (auto-loaded by Astro and `netlify dev`):

```sh
API_AUTHORITY=https://your-remote-api
```

## 🧪 Local testing

Two levels, depending on what you want to verify:

- **Fast app iteration** — `pnpm dev` starts the Astro dev server at `localhost:4321`. Best for pages/components. Note: sessions use a local dev driver here, not real Netlify Blobs.
- **Netlify parity** — `netlify dev` (Netlify CLI) layers the Netlify environment over the app: runs the SSR as a function, provides a local Netlify Blobs sandbox (so session storage is exercised), applies `_redirects`, and injects env from `netlify.toml`. This is the closest local match to production.

> `astro preview` / `pnpm run preview` does **not** work with the Netlify adapter. Use `netlify dev` instead.

## 🌐 Deploying to Netlify

This project targets **Netlify** via the [`@astrojs/netlify`](https://docs.astro.build/en/guides/integrations-guide/netlify/) SSR adapter. Build settings live in `netlify.toml`:

| Setting           | Value        |
| :---------------- | :----------- |
| Build command     | `pnpm build` |
| Publish directory | `dist`       |
| `NODE_VERSION`    | `24`         |

Set `API_AUTHORITY` (and `NOINDEX=false` for production) in the Netlify site's **Environment variables**. Netlify auto-detects pnpm from `pnpm-lock.yaml`. The SSR adapter bundles the server into a Netlify Function and emits `_redirects` automatically at build time.

## 🐳 Deploying as a Docker image

The app can also run as a self-contained Node server via the [`@astrojs/node`](https://docs.astro.build/en/guides/integrations-guide/node/) adapter. This is the default adapter, used for `astro dev`, local builds and the Docker image. Netlify builds switch to the Netlify adapter automatically through the `NETLIFY` environment variable Netlify sets.

```bash
docker build -t device-database-frontend .

# Production run (allow indexing). NOINDEX defaults to true when unset.
docker run -p 4321:4321 \
  -e API_AUTHORITY=https://api.example.com \
  -e NOINDEX=false \
  device-database-frontend
```

**Runtime config.** All app config is runtime-only: the server reads `API_AUTHORITY`, `CSR_API_AUTHORITY` and `NOINDEX` from the environment (`-e`), so a single image serves every environment — nothing is baked in at build time. `NOINDEX` defaults to `true` (no indexing) when unset; a flip takes effect on container restart (plus CDN cache TTL). The client-side API authority is served by the `/config.js` endpoint rather than inlined into the HTML, and `robots.txt` is server-rendered too, so it follows `NOINDEX` as well.

The server listens on `HOST=0.0.0.0` and `PORT=4321` (both overridable via env vars). The runtime image ships the server output in `dist/` plus a production-only `node_modules`. Astro and the adapter are bundled into `dist/`, so only packages the server imports at runtime belong in `dependencies`; everything else (including `astro` and build tooling) lives in `devDependencies` to keep the image small. Astro's sharp-backed `/_image` endpoint is unavailable in the container (the project doesn't use `astro:assets`, so nothing depends on it — revisit if that changes).

Images are published only when a GitHub Release is published (semver tags; prereleases skip `:latest`): `.github/workflows/deploy.yml` pushes an environment-agnostic image (`NOINDEX` and `API_AUTHORITY` are provided at runtime where the container is deployed; set `NOINDEX=false` for production) to GitHub Container Registry (`ghcr.io/<owner>/<repo>`). Pull requests build the image without pushing, as a validation check.

## ⚡ Caching

The site is server-rendered and meant to sit behind a CDN (Cloudflare in production, Netlify for
deploy previews). The server doesn't cache anything itself, it only sends headers for the CDN.

Pages call `Astro.cache.set()` and [`src/io/cache-provider.ts`](src/io/cache-provider.ts) turns
that into:

- `Cache-Control: public, max-age=<n>`, the TTL for browsers and the CDN alike. The CDN adds
  `Age` on the way through, so browsers count from the original render. It's `no-store` when
  there's no TTL. We don't use `s-maxage`, because Cloudflare turns off stale-while-revalidate
  when it's present.
- `Cache-Tag`, `Last-Modified` and `ETag` when the page provides them.

| Route                                                                  | TTL                      |
| :--------------------------------------------------------------------- | :----------------------- |
| `/`                                                                    | from the API's `max-age` |
| `/browse`                                                              | from the API's `max-age` |
| `/devices/:id`                                                         | from the API's `max-age` |
| `/devices/:id` (404)                                                   | 60s                      |
| `/surveys`                                                             | 1 day                    |
| `/about`, `/how-it-works`, `/editorial-stance`, `/imprint`, `/account` | 1 day                    |

Pages that don't call `Astro.cache.set()` get no cache headers. Fingerprinted assets under
`/_astro/` are served `immutable` for a year.

SSR requests with any cookie (including feature flags and login cookies), an `Authorization`
header, or `?feature=` always get `Cache-Control: private, no-store`. Responses that set or
delete cookies do too.
Browsers key their cache on the URL alone, so responses that change the session or the feature
flags (sign-in, sign-out, `?feature=`, the toggles on `/debug`) send `Clear-Site-Data: "cache"`.
Middleware disables Astro's cache headers for these responses so page TTLs cannot override this.
Netlify varies cached pages by query string, `Cookie`, and `Authorization` to keep these requests
away from anonymous cache entries.

> **Cloudflare** doesn't cache HTML by default and doesn't key on cookies, so it needs Cache Rules:
>
> - Bypass the cache when any cookie, an `Authorization` header, or a `feature` query parameter is
>   present. Origin headers can't stop Cloudflare from serving a copy it already has.
> - Otherwise make HTML eligible for cache, use the origin's cache headers, and bypass when there
>   are none.
> - Keep the query string in the cache key.

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).
