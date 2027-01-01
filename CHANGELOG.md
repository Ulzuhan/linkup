# Changelog

Notable changes to LinkUp. Format based on [Keep a Changelog](https://keepachangelog.com/1.1.0/),
versioning follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.15.0] - 2026-12-28

### Upgrade notes

- Follow the [supervised upgrade from 0.14.1](DEPLOYMENT.md#webhook-outbox-and-image-return). Let pending requests finish, keep the session secret stable and use one writer on the current SQLite file. An image return keeps the new tables. Reconcile expiry notifications before switching forward again.
- A receiver can accept a POST and lose the response. Verify the signature over the original body and [deduplicate deliveries](docs/decisions/0008-durable-webhooks.md#receiver-responsibilities) per subscription using `X-LinkUp-Delivery`.

### Added

- Keep signed webhook attempts across restarts, with a stable delivery ID, a 24-hour deadline and up to three attempts. Settings shows the next attempt, outcome and any queue overflow in all four languages.

### Fixed

- Cancel earlier deliveries when a webhook is paused, reconfigured, rotated or removed. Reactivation accepts new events only.
- Prevent repeated expiry notifications across overlapping scans and keep the selected review theme on direct Webhooks settings links.

## [0.14.1] - 2026-12-27

### Changed

- Share the keyboard-accessible application menu and preserve display preferences without changing short links, protected destinations or editor state.

## [0.14.0] - 2026-12-23

### Changed

- Keep protected rows in CSV exports and omit their destinations, route rules, titles and tags by default. Owners can include these fields for one migration download. Imports still require a new PIN.
- Open QR-Forge with the short URL, language and appearance. The library title is optional.

### Fixed

- Recognize additional automatic previews and speculative fetches so they do not spend a remaining click.
- Recover from a failed QR preview and refresh the displayed link state at expiry.

## [0.13.3] - 2026-12-23

### Fixed

- Preserve literal apostrophes, cleared titles, carriage returns and
  full-length titles in CSV transfers. A new final column records how
  each title was exported. Files without it keep the old import rules.

## [0.13.2] - 2026-12-21

### Changed

- Add Games to the app switcher in all four languages.

## [0.13.1] - 2026-12-21

### Changed

- Add OneLeft to the app switcher in all four languages.

## [0.13.0] - 2026-12-20

### Added

- A four-language settings area, reviewed CSV import with remapping and
  selective undo, and separate portable and statistics exports.
- Visitor guidance for PIN attempts, paused links, depleted click budgets
  and expiry. Protected journeys can return without resubmitting a form.
- A QR panel with PNG and SVG downloads, current status and explicit control
  over sharing a title with QR-Forge.
- Owner-scoped webhook editing, compact events, key rotation, active
  expiry notifications, bounded delivery retries and last-attempt feedback.

### Changed

- The fallback library fetches the current owner's visible page. Settings
  and visitor screens load their own bundles. Existing domains keep working
  while the editor and CSV tools use the default host.
- API secrets are revealed once in a non-cacheable response. A malformed
  bearer credential cannot silently use a browser session. The CSV reader
  handles empty tab-separated cells and spreadsheet formula prefixes.
- The binary return rehearsal now checks daily counters on both sides of
  the introduction of analytics in v0.12.0. No schema migration is required.

## [0.12.0] - 2026-12-20

### Added

- Personal click reports, rankings, complete UTC day comparisons and local
  CSV downloads in English, Spanish, French and German.
- Separate A/B results for each configuration in the measured window.
  Daily totals commit together with accepted redirects. The additive
  migration preserves existing addresses, lifetime counts and archives.

## [0.11.0] - 2026-12-20

### Added

- Create and edit links from the personal library in English, Spanish,
  French and German. The editor keeps drafts across theme and language
  changes and asks before discarding unsaved work.
- Simulate device, language, access, expiration, click limits and weighted
  experiments before saving. The simulator uses LinkUp's routing engine
  without opening destinations or spending clicks.
- Keep aggregate counts when a variant is renamed, removed or disabled.
  Archived clicks remain part of the existing link total.

### Upgrade

- Review the additive `link_variant_history` table and use a supervised
  deployment. Existing links and counts stay in place. Previously lost
  breakdowns cannot be recovered. See [ADR 0005](docs/decisions/0005-destination-editor.md)
  for the migration and image return procedure.

## [0.10.0] - 2026-12-19

### Added

- A personal library with favorites, folders, search, status and expiry
  filters, sorting, pagination and mobile cards in English, Spanish, French
  and German. Review real cumulative counts and per-variant totals.
- Select across pages to move, pause or resume eligible links. The last
  reversible change can be undone while the confirmation is visible.
  Single-link deletion requires confirmation.

### Upgrade

- The additive `link_favorites` table requires a supervised deployment.
  Existing links and counters stay in place. See
  [ADR 0004](docs/decisions/0004-link-library.md) for the migration review.

## [0.9.3] - 2026-12-18

### Fixed

- Reserve each redirect and its A/B count in SQLite before returning the
  destination. Concurrent requests, including PIN submissions, now respect
  the remaining click budget.
- Keep automatic previews from spending clicks or exposing target URLs for
  recognised preview agents, declared prefetches and HEAD requests. Avoid
  leaking protected destinations or aliases in manual previews and access
  logs. Unmarked GET requests can still count as visits.

### Changed

- Preview cleaned URLs before saving, compress public assets and paginate the
  HTML fallback. Update English, Spanish, French and German.
- Ship the static server with its own readiness check while preserving UID
  and GID 10001 and the existing SQLite store. For Compose upgrades remove
  the old `wget` healthcheck override and inherit the image probe. See
  [DEPLOYMENT.md](DEPLOYMENT.md#upgrading).

## [0.9.2] - 2026-12-16

### Changed

- Open the StatusDrop dashboard from the app switcher. Keep System status on
  the public board for visitors and signed-in users in all four languages.

## [0.9.1] - 2026-12-15

### Changed

- Remember the selected language and theme when opening KaiCorp Account and
  switching between hosted tools. Keep sign-in URLs and session handling
  unchanged.

## [0.9.0] - 2026-12-14

### Changed

- Use a React workspace for creating, finding and managing links, with a
  browser-only cleaning example on the public page. The interface supports
  English, Spanish, French and German, with light and dark themes.
- Keep drafts across language changes and show the cleaned destination,
  advanced routing, limits and PIN controls in the editor. Go continues to
  serve the embedded application and handle redirects on the existing store.

### Fixed

- Show the current destination in previews after editing a link.
- Use the same loopback address for local QR codes and copied links.

## [0.8.10] - 2026-12-14

### Fixed

- Keep the demo glow inside the page on narrow screens so the public landing
  page fits the viewport with the app menu open or closed.

## [0.8.9] - 2026-12-14

### Changed

- Use the shared KaiCorp header in four languages and keep PIN and URL fields
  intact when changing language or appearance.

## [0.8.8] - 2026-12-08

### Changed

Dependency updates that Renovate merged after CI passed. No change to
LinkUp's own code, database schema, API, sessions or runtime
configuration. `release/deploy.json` is `auto`.

- fix(deps): update module github.com/coreos/go-oidc/v3 to v3.22.0 (#51)

## [0.8.7] - 2026-12-06

### Changed

- The KaiCorp app switcher and the footer list TripPanel
  (`trippanel.kaicorplabs.com`), after LinkUp, as the KaiCorp Labs home page
  does. Signed in, the switcher link carries `/?sso=1` like the other tools.
- No change to LinkUp's own code, database schema, API, sessions or runtime
  configuration: only `internal/web/templates/layout.html` changes, and
  `tests/web_test.go` checks both links. `release/deploy.json` stays `auto`.
- Released by hand because the template is part of the image, which the
  automatic release counts as human; from here it goes back to Renovate's
  updates.

## [0.8.6] - 2026-12-04

### Changed

No change to LinkUp itself: the image is built from the same code as 0.8.5,
and nothing in the database schema, API, sessions or runtime configuration
changes. `release/deploy.json` stays `auto`.

- The weekly Trivy scan follows the newest `vX.Y.Z` on `linux/arm64`, which is
  what the KaiCorp CD runs, on `ubuntu-24.04`. It used to scan `latest`, which
  stopped moving at 0.8.0 (amd64 only) when releases moved to tags (#47).
- `artifact-roundtrip` gets 20 minutes, and every `apt-get` call has a timeout
  and retries: on 2026-12-04 a slow mirror hung it and the publication of 0.8.4
  had to be rerun (#47).
- Released by hand because these workflows are not among the files the
  automatic release ignores; from here it goes back to Renovate's updates.

## [0.8.5] - 2026-12-04

### Changed

Dependency updates that Renovate merged after CI passed. No change to
LinkUp's own code, database schema, API, sessions or runtime
configuration. `release/deploy.json` is `auto`.

- fix(deps): update module modernc.org/sqlite to v1.64.0 (#46)

## [0.8.4] - 2026-12-04

### Security

- The runtime image picks up the Alpine fixes for busybox (CVE-2026-140044,
  1.37.0-r32) and OpenSSL (CVE-2026-107494 and CVE-2026-124709, 3.5.10-r0).
  0.8.3 carries the affected packages; its Go binary has no known fixed HIGH or
  CRITICAL vulnerability. No Go source or module changes since 0.8.3.
- The runtime stage is always rebuilt without cache in CI, so `apk upgrade`
  cannot be reused from an older layer.

### Changed

- CI tests every candidate against the previous published release, resolved
  from the tags and verified by its signed run, with the full image-return
  rehearsal on amd64 and arm64. `release/deploy.json` declares the CD lane;
  schema/writer/readiness or contract changes require `manual`.
- The stable tag `v` + `VERSION` authorizes publication. The per-version
  bootstrap manifests and the frozen production Go hash list are retired.

## [0.8.1] - 2026-10-06

### Fixed

- OIDC API keys use server-generated typed subject IDs and exact key/session
  revalidation. Historical untyped OIDC keys fail closed and need reissue if
  present; standalone key behavior and the SQLite schema remain unchanged.
- `/healthz` verifies SQLite readiness with a fresh read-only connection;
  `/health` retains HTTP liveness. Readiness does not establish write access,
  free space or full database integrity.

### Changed

- Publish the scanned and tested OCI without rebuilding, with exact source,
  version and signed workflow run/attempt verification. This first corrected
  image uses the supervised bootstrap lane, with no floating tags or automatic
  return to 0.8.0. Deployment and automation activation require separate review.
- Track the inherited JWT group-projection limit separately. This release does
  not claim immediate group or consent revocation.

## [0.8.0] - 2026-09-25

### Changed

- **The interface is the family's now.** The dashboard, the front page and
  the public pages are rebuilt on the same hand-written design system as
  DocDrop, class for class: the glass header with the brand on the left and
  the account menu and theme switch on the right, the ember accent for what
  acts or counts down and ice for what is private, Space Grotesk, Inter and
  JetBrains Mono shipped inside the binary, cards on a canvas of two glows
  and a dot grid, and the same footer with the house credit. Dark by
  default with a light theme behind the switch, kept under the same
  `localStorage.theme` contract (`dark`, `light` or `system`) as the other
  tools and resolved before the first paint; `?theme=light|dark` on any
  address forces one look for that page load.
- **And a voice of its own inside that system.** LinkUp's accent is a teal
  of its own (the family's ember stays for what runs out: expiry rings and
  click budgets), the mark is a tilted link with the spark of a cut, and the
  paste card shows the product instead of a decoration: an example URL
  losing its trackers on a loop until you paste one. The page head counts
  what LinkUp is about: trackers cut, and visitors identified, which is
  zero and cannot go up.
- **The dashboard reads like DocDrop's.** A paste card where the drop zone
  would be, with the strip preview showing the pasted URL with the tracking
  parameters struck through next to what will be stored; a "New links"
  panel beside it with segmented controls for expiry, click budget and
  redirect code, the PIN, and everything else (slug, domain, folder, tags,
  routing) behind one disclosure; a summary line that says what the next
  link will be. Links are cards with an icon tile, the short address, the
  destination, the clicks, the rules, the actions, and a ring that shows
  how much of the click budget or the lifetime is left. Folder chips and a
  search box (`/` focuses it) sit above the list; tags are clickable filters.
- **Settings has a home.** It is reached from the account menu, and it now
  carries an Appearance section (light, dark or system)
  alongside API keys, domains, webhooks and import/export, each as a card.
- Folders get a dialog with a name and a colour instead of `prompt()`; every
  destructive action asks in a dialog instead of `confirm()`. The CSV import
  is a drop zone that reports what happened.
- The overview says something: trackers cut across the whole collection in
  the page head, clicks and links under the list. The webhook form offers
  the events the server actually emits (`link.created`,
  `link.self_destructed`, `link.deleted`); it used to offer
  `link.expired_ttl`, which nothing dispatches. The public preview no longer
  links to QR-Forge when no QR-Forge is configured, and the PIN page no
  longer offers a link that led straight back to itself.

### Removed

- `static/css/kaicorp.css` and `static/css/landing-polish.css`, the copies
  synced from the kaicorplabs repository. The house look is now in LinkUp's
  own stylesheet, ported from DocDrop; a future `sync-theme.sh` run would
  copy the two files back and nothing would reference them.

### Fixed

- The runtime image upgrades its Alpine packages at build time. The base is
  pinned by digest, so a fix published after that digest was cut (this
  week: OpenSSL, CVE-2026-45447) was missing from the image and the scan
  that gates every build failed.

## [0.7.1] - 2026-09-15

### Fixed

- **The page no longer scrolls sideways at 320 px.** The feature cards sat on
  a `repeat(auto-fit, minmax(19rem, 1fr))` track, and a track minimum is a
  floor the grid will overflow its container to honour: on the narrowest
  phone the card came out 304 px wide inside a 286 px column and pushed the
  document one pixel past the viewport. Every `auto-fit` track now takes its
  minimum through `min(…, 100%)`, which keeps the intended width whenever
  there is room and collapses to the column when there is not. Swept from
  320 to 1920 px, clean at every width.

## [0.7.0] - 2026-09-15

### Changed

- **A new look, and a new frame around it.** The dashboard, the front page
  and the public pages are rebuilt from scratch in paper and ink: a warm
  sheet, near-black type, hairline rules and one colour of signal, a
  vermilion kept for what gets cut and what gets deleted. Headlines are set
  in a serif (Instrument Serif), the interface in a grotesk (Geist), every
  URL in a typewriter mono (IBM Plex Mono); all three ship inside the binary
  under the SIL Open Font License (see `static/fonts/OFL.txt`). Paper is the
  default and an ink variant sits behind a switch, resolved before the first
  paint; `?theme=light` or `?theme=dark` on any address forces one look for
  that page load without remembering it.
- The signed-in pages are an app shell now: a sidebar with the way around
  and the folders (with counts), and the page beside it. On a phone the
  sidebar folds into a top bar and the folders become chips. The front page
  and the public pages keep a masthead and a colophon instead.
- The composer is one field on one rule and one button; the rest waits
  behind "Options", grouped by what it is for. The strip preview shows the
  pasted URL with the tracking parameters struck through next to what will
  be stored. Links are rows of a ledger, not table cells: the short address,
  the title in italics, the destination, the rules, the clicks as a serif
  numeral with the budget as a bar, and the actions in one place. A search
  box filters as you type (`/` focuses it) and tags are clickable filters.
- Folders get a dialog with a name and a colour instead of `prompt()`; every
  destructive action asks in a dialog instead of `confirm()`. Settings has
  its sections in the sidebar, dates instead of raw timestamps, and a
  drag-and-drop CSV import that reports what happened. The front page
  carries an interactive demo of the cleaner that runs in the browser and
  sends nothing anywhere.
- The overview says something: links answering right now, total clicks with
  when the last one happened, tracking parameters stripped across the whole
  collection, and how many links carry a PIN, an expiry or a click budget.
- The webhook form offers the events the server actually emits
  (`link.created`, `link.self_destructed`, `link.deleted`). It used to offer
  `link.expired_ttl`, which nothing dispatches.
- The public preview no longer links to QR-Forge when no QR-Forge is
  configured, and the PIN page no longer offers a "see where it goes first"
  link that led straight back to the PIN page.

### Removed

- The KaiCorp house theme (`kaicorp.css`, `landing-polish.css`, the mark and
  the Inter, Space Grotesk and JetBrains Mono files). LinkUp has its own
  identity now; the colophon still credits KaiCorp Labs and, when
  `KAICORP_FOOTER_LINKS` is set, links to the other tools. A future
  `sync-theme.sh` run would copy the two stylesheets back; nothing
  references them.

## [0.6.1] - 2026-09-15

### Fixed

- **An ended link answers 410 with its reason, not 404.** A link that had
  expired, been paused by its owner or spent its click budget was answered
  with 404 "Link Not Found", as if it had never existed: the resolver hands
  the link back together with an error in that case, and the redirect handler
  read the error first, so the 410 page was never reached. The 404 stays for a
  slug nobody created.

## [0.6.0] - 2026-09-11

### Changed

- **People are identified by the OIDC subject, not by the login name.** Links,
  folders, custom domains, API keys and webhooks are now owned by the `sub`
  claim. Until 0.5.2 the owner column held `preferred_username` (or the email
  when the provider sent none), so a person who changed their email at the
  provider lost sight of everything they had created. The subject never
  changes. The account menu still shows the login name.
- Rows created before 0.6.0 are adopted automatically: the first time a person
  signs in, whatever was stored under their login name or email moves to their
  subject. Rows under a login name that no longer exists (a provider migration
  that renamed people) need one SQL statement per name, with the service
  stopped: `UPDATE links SET created_by = '<subject>' WHERE created_by = '<old
  name>'`, and the same for `folders`, `custom_domains` (`created_by`),
  `api_keys` and `webhooks` (`user_id`).

### Fixed

- API keys created before 0.6.0 keep working: the live-login check behind each
  key looks the owner up by subject **or** by login name.


## [0.5.2] - 2026-09-09

### Added

- PKCE (S256) on the authorization request. OAuth 2.1 providers such as
  Supabase Auth refuse an authorization code flow without it; the verifier
  travels in the same five-minute state cookie and is sent at the token
  exchange. Providers that do not require PKCE ignore it.

## [0.5.1] - 2026-09-09

### Changed

- Pin the release and CI toolchain to Go 1.27.1, preventing implicit toolchain
  downloads in Docker/CI. The toolchain update itself does not change the API,
  database or OIDC policy; the separate logout-validation fix is listed below.
- CI checks reachable vulnerabilities with pinned govulncheck v1.7.0.
- Release scans and publishes a single OCI artifact with SBOM/provenance,
  preserving its digest instead of rebuilding after the security scan.
- PR CI exercises that same OCI build/scan/digest path with read-only repository
  permissions and no registry login or publication. Verified layouts are retained
  for three days for isolated staging and inspection; no release is implied.

### Added

- Groups fall back to the access token's `groups` claim when UserInfo carries
  none. Supabase Auth answers UserInfo with the bare subject and puts the group
  list in the access token through a claims hook; UserInfo stays the live
  authorization check (a revoked token is refused there first), the token only
  supplies the list. Providers that return groups in UserInfo are unaffected.
- Reproducible authorization microbenchmarks backed by temporary SQLite and a
  signed HTTP test IdP, including a live UserInfo request on every operation.

### Fixed

- Require a present, unexpired `exp` claim in signed back-channel logout tokens,
  as required by [OIDC Back-Channel Logout 1.0](https://openid.net/specs/openid-connect-backchannel-1_0.html#LogoutToken).
  Previously a token without `exp` could pass the other checks. Invalid expiry
  must neither revoke a session nor consume its replay identifier. Authentik
  2026.8.0 emits `exp`; issuer/audience, groups, session TTL and SQLite schema
  are unchanged. This is unreleased and needs a new OCI/staging verification.

## [0.5.0] — 2026-09-04

### Changed

- OIDC authorization uses live UserInfo groups on every authenticated request,
  with a five-second timeout and no stale-permission fallback. Configure
  `LINKUP_REQUIRED_GROUP` to revoke application access by group removal.
- OIDC sessions are now revocable records in SQLite, with encrypted access
  tokens. Existing cookies require a new login. Sessions cannot outlive the
  access token (no automatic refresh), or the 12-hour absolute limit.
- In OIDC mode, API keys require the owner's latest unexpired, live-verified
  login; keys cannot bypass group revocation or inherit group admin powers.
  Standalone API-key behavior is unchanged.

### Added

- Signed OIDC `POST /auth/backchannel-logout`, with audience/issuer/signature,
  event, nonce, issued-at, expiry and persistent replay validation. Local logout
  also deletes the server session, invalidating saved copies of its cookie.
- Regression tests for real signed OIDC login, current group changes, API-key
  authorization, provider failures, token expiry, restart and logout validation.

### Fixed

- Session age is enforced by the server, with a 12-hour lifetime. Missing,
  negative, future and expired timestamps are rejected even if the cookie is
  replayed manually.
- PIN-protected links require the PIN before exposing their destination through
  the public preview page.

## [0.4.0] — 2026-09-02

### Added

- **The QR code is drawn here.** `GET /api/links/{id}/qr.svg` and `qr.png`,
  behind the same ownership check as the link itself — a QR is a picture of a
  private destination, and handing it out hands out the destination. The modal
  shows it and offers the PNG for download. One pure-Go dependency, no CGO, so
  the binary stays static.

### Changed

- **The link to QR-Forge carries the intent** instead of a loose parameter:
  `/new?url=…&title=…&from=linkup` opens a form that is already filled in. And
  it sends the *short* URL, not the destination — a QR of the destination
  bypasses LinkUp, so the click is never counted and the target can no longer be
  changed, which is the whole point of the link.

## [0.3.0] — 2026-09-02

### Added

- **Links can be edited.** An Edit button on every link opens a dialog with
  everything but the address: destination (cleaned again on save), title,
  folder, tags, redirect code, PIN — set a new one or remove it —, expiry, click
  budget, whether the link is active, and the per-device targets. Moving a
  link between folders is the folder field of that dialog.
- **Folders can be renamed and deleted.** With a folder selected, Rename and
  Delete folder appear next to the tabs. Deleting a folder never deletes a
  link: its links go back to All links, in the same transaction, and the
  confirmation says so.
- `PATCH /api/folders/{id}` renames or recolours a folder.

### Changed

- `PATCH /api/links/{id}` now takes `expires_in_hours` and `redirect_type`,
  treats zero as "clear" for the click budget and the expiry, cleans the iOS
  and Android targets like the main one, and refuses a folder that is not
  yours — a folder id is not a secret, and a link moved into somebody else's
  folder would appear in their view.

## [0.2.3] — 2026-09-02

### Changed

- **The footer is exactly the house's.** The tagline under the common line
  ("Sovereign, privacy-first redirect infrastructure…") is gone: it read well
  on its own and broke the one thing the footer is for, which is looking the
  same in every tool. The promise it carried lives on the front page.

## [0.2.2] — 2026-09-02

### Changed

- **The Content-Security-Policy no longer allows inline styles.** The
  templates carried 163 `style=` attributes and the policy had to say
  `'unsafe-inline'` for them; every one moved into the stylesheet, the one
  piece of data that used to travel in a style attribute — a folder's colour —
  is an SVG fill now, and the box the script used to show and hide goes by the
  `hidden` attribute. A test renders every page with a link that has a PIN,
  tags and a folder and fails on the first inline style that comes back.
- **The public pages — where a link goes, the PIN, the errors — are composed
  like the rest**: same workspace, same card, no emoji medallions.
- The README shows the dashboard.

## [0.2.1] — 2026-09-02

### Fixed

- **The site could look unstyled for hours after a deploy.** The stylesheet
  changed behind the same address and nothing here said how long it could be
  kept, so the CDN in front served the previous version for its default four
  hours while the new pages asked for classes it did not have. Assets now carry
  the build's digest in their URL — a new build is a new address — and answer
  with cache headers to match: versioned files are immutable, anything else
  lives a day.

## [0.2.0] — 2026-09-02

### Added

- **A front page.** An anonymous visitor used to land on the dashboard with
  nothing in it and a sign-in button in the corner. The root is now a front
  page: what the tool does, a link before and after, where to sign in and where
  to ask for an account. Signed in, the same address is the workspace.

### Changed

- **The chrome is the house's.** Header and footer are the same bar and the
  same foot as in the other KaiCorp Labs tools: the mark, the tool's name, and
  on the right one account menu — who you are, settings, your account at the
  provider, sign out. The foot says who built it and, only when the operator
  sets `KAICORP_FOOTER_LINKS`, links to the other tools: in somebody else's
  deployment those links are advertising, so by default they are not there.
  The tagline stays in the foot.
- **Composed with the shared theme.** `kaicorp.css` and `landing-polish.css`
  ship as generated copies from the kaicorplabs repository and the pages use
  their composition. LinkUp keeps its own palette, as every tool of the house
  does; what is shared is the type and the frame.
- **Phones.** Under 640 px the links table becomes a stack of cards with the
  actions in reach, the inline forms in Settings stack instead of squeezing the
  field, the header no longer breaks the username in half, and nothing you can
  press is under 36 px tall — 44 on touch screens. Emoji left the buttons,
  headings and labels.

### Fixed

- Every page was titled "Dashboard", including the front page an anonymous
  visitor saw; the favicon was an emoji rendered by whatever font the visitor
  had.

## [0.1.5] — 2026-09-02

### Fixed

- **The preview page showed a signed-out header to someone who was signed in.**
  It passed an empty session to the template on purpose — the page is public and
  always will be — but that also decides what the header draws, so arriving from
  your own dashboard looked like the session had dropped. The PIN and error
  pages had the same omission. Reading the session there decides nothing about
  access; it decides whose name appears in the corner.

## [0.1.4] — 2026-09-02

### Fixed

- **Sign-in failed when the provider was reached over an internal address.**
  The provider derives the issuer from the Host it is asked on, so the token
  minted during the server-side code exchange carried the internal issuer while
  the verifier expected the public one. Both are the same provider and both are
  legitimate; both are now accepted, and every other issuer is still rejected —
  the check moved out of the library rather than being switched off.

## [0.1.3] — 2026-09-02

### Changed

- The sign-in button no longer names a specific identity product. It said
  "Login with Authentik", which is right for one deployment and wrong for every
  other; `LINKUP_OIDC_PROVIDER_NAME` decides, defaulting to "your provider".

## [0.1.2] — 2026-09-02

### Fixed

- **The site was served without styles.** Every `/static/*` request answered 404:
  `StaticFS` hangs off a sub-FS already rooted at `static`, so without
  `StripPrefix` the file server looked for `static/css/app.css` inside `static/`.
  The dashboard rendered unstyled, the health check passed and nothing failed
  loudly, which is how it reached production. Covered by a test that goes
  through the real router, because the bug was in how the handler was mounted.

### Security

- **Security headers now travel with the application**: Content-Security-Policy,
  Referrer-Policy, Permissions-Policy, and `X-Frame-Options: DENY`. A
  self-hosted copy gets the same protection as ours without knowing they exist.
  `X-XSS-Protection` is gone — obsolete, ignored, and harmful in the browsers
  that honoured it.

### Changed

- **Fonts are self-hosted.** The stylesheet's first line fetched them from
  Google on every page load, in a product whose argument is that it sends
  visitors nowhere. The three variable fonts ship inside the binary.
- **The QR preview no longer calls a third party.** It was fetched from
  `api.qrserver.com` with the short URL in the query string, handing away the
  one thing this product keeps. The button opens the operator's own QR-Forge.

## [0.1.1] — 2026-09-02

### Fixed

- The OIDC variable held the discovery document rather than the issuer, so the
  library appended `/.well-known/openid-configuration` to a URL that already
  ended in it and sign-in failed at the first step. Both variable names are
  accepted and the suffix is trimmed.
- Declares the Go version the module actually needs. `go.mod` asked for 1.27
  while the Dockerfile pinned 1.24; outside a container Go silently downloads
  the toolchain a module asks for, so CI never disagreed and the image build
  died the first time it ran.

### Added

- `LINKUP_OIDC_INTERNAL_BASE`, so server-to-server calls to the provider do not
  have to leave the host and come back.

## [0.1.0] — 2026-09-01

First release.

### Security

- **Webhook destinations are validated, and validated twice.** A target URL went
  from the database straight into an HTTP POST with no checks: an address in a
  reserved range was accepted and the server made that request. Destinations are
  now checked when stored and again before each delivery, on resolved addresses
  rather than on the hostname, and the outbound client no longer follows
  redirects — one hop undid the whole check.
- **The server refuses to start with an open panel.** With `LINKUP_DEV_MODE` on
  and OIDC unconfigured, any request without a cookie received an administrator
  session. That is now fatal at startup unless bound to loopback.
- **Abuse limits.** Writes are budgeted per authenticated identity and PIN
  attempts per link, with a growing lockout. Neither uses the visitor's address,
  because the product does not look at it.
- **Link destinations in reserved ranges are refused by default**, with
  `LINKUP_ALLOW_PRIVATE_TARGETS` for instances meant to shorten intranet URLs.
  Webhooks get no such switch.

### Added

- Administration resolved from an OIDC group (`LINKUP_ADMIN_GROUP`), with the
  username list kept only as a fallback for providers that emit no groups.
- Release workflow publishing to GHCR with SBOM and provenance, behind a Trivy
  gate that blocks fixable HIGH and CRITICAL findings.
- Weekly vulnerability scan of the published image.
- Renovate configuration.
- Security policy, contribution guide and the first architecture decision record.

### Fixed

- **The build.** `cmd/linkup/` was never committed: an unanchored `linkup`
  pattern in `.gitignore` matched the source directory as well as the compiled
  binary, and `go build ./...` passes without an entrypoint because it only
  compiles libraries. CI had been red since the first push.
- Module path now matches the repository URL, so `go get` works.
