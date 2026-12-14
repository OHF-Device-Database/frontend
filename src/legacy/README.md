# The old design

Production runs the old design until the redesign is revealed. The new design
is behind the `redesign` feature flag (see `src/types/feature.ts`); this folder
holds the old one, as it was at b004358.

- `styles/global.css` is the old stylesheet. `Layout.astro` links it instead of
  `src/styles/global.css` while the flag is off, so a visitor only downloads
  one design. Files the redesign changed are copies here, the rest are shared.
- `components/` and `pages/` are the old header, footer, account menu and
  content pages. The device page has no old design any more: it's in the new
  design whatever the flag (view and edit mode), with its own stylesheets, and
  only the header and footer around it follow the flag.
- `styles/ohf.css` adds the OHF tokens and `ui-*` components to the old shell,
  for pages that are in the new design either way (`<Layout ohf>`: /debug and
  the device page).

## Gating new work

- Pick the design on the server with `feature("redesign")`, never with css or
  client code, so there is no flash and the old design ships no new code.
- A page: keep the redesigned page in `src/components/pages/`, the old one in
  `pages/` here, and switch in the route file. A route that switches must be
  server-rendered (`export const prerender = false`).
- A component: `{feature("redesign") ? <New /> : <Legacy />}`.
- Before changing a stylesheet the old design also uses, copy it here and point
  `styles/global.css` at the copy, so the change can't reach the old design.
- Client code for only one design: load it from that design's markup (see the
  lazy islands in `src/islands/client.ts`).

When the redesign is revealed, delete this folder, the flag and the
`feature("redesign")` branches. The about, how it works, editorial stance,
imprint, account, debug and edit playground pages are server-rendered only so
they can switch: prerender them again (`getStaticPaths = localeStaticPaths`
instead of `prerender = false`).
