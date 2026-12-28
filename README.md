# LinkUp

**A URL shortener that does not watch the people who click.** Self-hosted, one
static binary, no telemetry.

[![CI](https://github.com/Ulzuhan/linkup/actions/workflows/ci.yml/badge.svg)](https://github.com/Ulzuhan/linkup/actions/workflows/ci.yml)
[![Go](https://img.shields.io/badge/go-1.26%2B-00ADD8?logo=go&logoColor=white)](go.mod)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Most shorteners are surveillance with a convenience feature attached: they log
addresses, fingerprint browsers, set cross-site cookies and sell what they
learn. LinkUp keeps the convenience and drops the rest.

![LinkUp library with synthetic links, folders, click counts and status filters](docs/screenshots/dashboard.png)

## What "privacy-first" means here, precisely

Vague promises are worthless, so here is the exact shape of it:

- **Redirect counters** store lifetime totals per link and A/B variant,
  the last click time and daily counts by link, configuration and variant.
  Daily detail covers 180 complete UTC days and the current day. LinkUp does
  not store visitor IP addresses, referrers or User-Agent strings. HTTP
  access logs use route patterns instead of aliases.
- **Request headers** can identify a preview and select a language or device
  destination in memory. A redirect does not need a tracking cookie. The UI
  can remember language and theme preferences. Dashboard sign-in uses cookies.
  HEAD, recognized previews and speculative requests do not spend a use.
  Detection relies on request headers and cannot identify every automated
  client. Test a one-use link through its preview or QR tab before sharing.
- **Destination cleaning** removes known tracking parameters from the URL
  used for redirection. The submitted main URL is retained for link management.
  Treat the database, exports, configured webhook recipients and backups
  accordingly. A reverse proxy and the destination have independent policies.

```
in   https://example.com/article?utm_source=newsletter&utm_medium=email&id=7
out  https://example.com/article?id=7
     stripped: utm_source, utm_medium
```

Removing query parameters is easy. Removing only the ones that track you, and
leaving the ones the page needs to work, is the whole job. `utm_*`, `fbclid`,
`gclid`, `msclkid`, `mc_eid` and `igshid` go; `id=7` stays.

**One consequence, stated plainly:** because no visitor is identifiable, there
is no per-visitor rate limit. Writes are budgeted per signed-in identity and PIN
attempts per link. A limiter that quietly looked at addresses would make the
promise above worthless, so there isn't one.

## Features

- **Custom or generated slugs** — `link.example.com/roadmap`, or a compact
  base56 slug.
- **Expiry by date or by click budget** — valid for 48 hours, or self-destruct
  after 50 visits.
- **PIN-protected links**, bcrypt-hashed, with an attempt budget per link.
- **Conditional routing** by device or locale, and A/B splitting.
- **Destination editor and simulator** for signed-in users. Try a visitor's
  device, browser language and A/B assignment before saving. Previews do
  not open a destination or consume a click. Retired variant counts remain
  visible in the library. [ADR 0005](docs/decisions/0005-destination-editor.md)
  covers routing priority, PIN simulation and the additive database change.
- **One default host** in the editor and transfers. Existing addresses
  on previously configured domains keep their original routing.
- **Destination preview** at `/preview/<slug>`. A live, open link shows the
  main target. A click limit or legacy URL credentials restrict the preview
  to the host. A PIN gates access. Paused, expired and spent links have
  distinct recovery advice and hide the destination.
- **Personal library** with favorites, folders and search by title, tag,
  short address or destination. Press `/` to search. Choose 25, 50 or 100
  rows per page. The same controls work on mobile.
- **Multi-page actions** to move, pause or resume eligible links. Select
  the current page first, then extend selection to all matching results.
  A changed selection is checked before writing.
- **Click overview** with totals for the current filters, individual link
  counts, last click and A/B results. Each bar represents a recent link.
- **Personal analytics** for a link, a folder, favorites or all your links.
  Compare 7, 30 or 90 complete UTC days, inspect changes in A/B allocation
  and download the daily series, matching links or variant counts as CSV.
- **Reviewed CSV transfers** with header detection, folder selection,
  duplicate and alias checks, previews and a short undo window.
- **Personal settings** in English, Spanish, French and German. Manage
  hashed API keys and signed webhook subscriptions, rotate a signing key,
  check the next retry and copy a delivery ID. Pausing a recipient cancels
  its pending deliveries. Resuming it enables new events only.
- **Local PNG and SVG codes** encode the short address. Opening
  [QR-Forge](https://github.com/Ulzuhan/qr-forge) carries that address into a
  static design by default. The handoff includes the short address, language
  and theme. Publishing the destination or PIN is unnecessary. The title goes
  into the initial URL only when the owner selects it in the QR tab. Keep
  sensitive text out of that field. The public preview never adds a title.
  Edit the destination in LinkUp to keep the printed short link valid.
  An optional dynamic QR adds a QR-Forge redirect before LinkUp. A scan and
  a successful LinkUp click can describe the same visit. Neither counter
  measures unique people.

## Transferring links

Open `/settings?tab=import` from the library. Try the example or choose a
UTF-8 CSV with headers. LinkUp reads commas, semicolons and tabs. The file
limit is 10 MiB, with up to 10,000 records, 64 columns and 50 selected
PIN-protected links per batch. Always check column assignments, especially
when importing files from other tools.

```csv
target_url,slug,title,max_clicks,expires_at,pin,status
https://example.org/docs,guide,Guide,150,,,active
https://example.org/archive,archive,Past events,,,,paused
```

The preview checks the upload on the server. It leaves links unchanged.
Correct an alias, exclude rows or download the issues by record number.
Cleaned destinations already in this account or file are skipped by default.
Allow repeated destinations explicitly when needed. An existing slug cannot
be replaced. Confirmation creates the selected eligible rows together. If a
response is lost, retry from the same review. Undo is available for five
minutes for untouched, unvisited links without favorites. A process restart
invalidates pending reviews and undo. Check your library before starting over.

Use `/settings?tab=export` to select a folder or your whole library.

- **Portable** includes default-host destinations, routing rules, tags,
  paused state, expiry and remaining click allowance. It omits PIN values,
  favorite flags and click history. Both the portable CSV and the original
  export omit targets, routes, titles and tags for PIN-protected rows by
  default. A signed-in owner can explicitly include them for a single
  portable download of their own links. Anyone with that file can open
  those destinations directly. Keep it private. Supply the missing
  destination and a fresh `pin` column for protected rows or leave them
  excluded. The protected export requires the current signed-in owner,
  `scope=mine`, `format=portable` and a matching `X-LinkUp-Protected-Owner`
  header. A URL or bearer token alone cannot opt in. Ended links stay excluded on import.
  Keep the final `linkup_title_encoding` column to preserve literal apostrophes,
  line endings and titles up to 1,024 bytes when moving links between instances.
- **Statistics** includes aliases, counts, state and times. It omits titles,
  original addresses and destinations. Treat even a short alias as private
  if possession of the link grants access.

Keep files confidential. Deleting an imported link cannot recall a notification
already sent. [The API and delivery guide](docs/decisions/0007-transfers-and-integrations.md)
covers payloads and signing. [Webhook retries](docs/decisions/0008-durable-webhooks.md)
explains how to recognise duplicates and handle unavailable receivers.

LinkUp keeps pending deliveries in SQLite across restarts. Up to three attempts
use the same signed body and `X-LinkUp-Delivery` ID within 24 hours. After
checking the signature, record the ID with the action in one transaction on
the receiver. The first request might have succeeded even if its reply was
lost. Check **Settings → Webhooks** for the next retry, expiry or skipped
notifications if the queue fills.

## Reading your reports

Choose **Analytics** in the library or select a link's click count. Use
the chart with a pointer, touch or the arrow keys. Switch to the table for
exact daily values. **View all** lets you search the ranking by title or
short address. Pasting a complete short address selects the exact domain
and case-sensitive slug. Search stays in the current tab. Export includes
matching links on every page.

Reporting starts when this version first measures a link. Earlier clicks
stay in the all-time total. The opening partial day stays out of the daily
comparison. Until the first complete day is available, the ranking uses
all-time totals. Blank cells in the daily CSV mean unknown activity. A
zero means the day was covered and had no clicks. Averages use measured
days. Comparisons require two complete windows.

An experiment records the share of redirects assigned to each variant.
The expected share comes from the configured weights. These numbers
cannot establish unique visitors or conversions. If a split changes,
the report separates the configurations, including changes on the same
day. All-time totals already include retired variants.

See [ADR 0006](docs/decisions/0006-personal-analytics.md) for the read API,
database migration, retention and return procedure.

## What counts as a click

LinkUp confirms a redirect in SQLite before releasing the destination. When
one use remains, one simultaneous request can take it. A click records this
decision even if the visitor disconnects or the destination fails to load.

HEAD, explicit previews, recognised link cards and declared prefetches do not
spend a click. A client that sends an ordinary GET with no distinguishing
signal can still use a click. A click limit controls access through LinkUp.
Anyone who receives the final URL can copy it.

See [ADR 0003](docs/decisions/0003-admitting-redirects.md) for the PIN form,
automatic preview policy and single-writer assumption.

## How fast, measured rather than claimed

```
goos: linux · goarch: amd64 · cpu: Intel(R) N150
BenchmarkLRUResolution-4    5390128    232.9 ns/op    320 B/op    1 allocs/op
```

This historical benchmark measures a warm cache lookup only. The HTTP
response also includes routing and the SQLite write. Run `make bench` to
measure the lookup on your machine.

**And the honest footnote:** against a network round trip of 20–100 ms, that
number is noise. Nobody perceives it. Go was chosen for footprint — the
container is capped at 128 MB and never approaches it — and for a static binary
with almost nothing to scan for vulnerabilities. The speed is a pleasant
side effect, not the argument.
[ADR 0001](docs/decisions/0001-go-for-the-redirect-engine.md) sets that out in
full, including the reasons that do not hold.

## Architecture

```
GET /roadmap
    │
    ├── recognised preview or prefetch ──▶ generic 200 or empty 204
    │
    ▼
exact LRU lookup ── miss ──▶ SQLite lookup
    │                             │
    ◀─────────────────────────────┘
    │
    ▼
check access and choose route ──▶ conditional SQLite write ──▶ 301/302
```

- **Backend** uses Go 1.26 or later with `chi`. The release build uses Go 1.27.5 without CGO.
- **Storage:** SQLite in WAL mode, pure-Go driver.
- **Dashboard** uses React and TypeScript over the Go JSON API. The shared navigation,
  templates, scripts and fonts ship in the Go binary through `embed.FS`.
  See [the frontend build](docs/decisions/0002-react-dashboard.md) when editing the UI.
- **Auth:** OpenID Connect, with everything resolved from the provider's
  discovery document — no provider-specific URL is written anywhere in the code,
  so switching providers is changing one variable. Sessions are AES-GCM sealed
  cookies.

## Quick start

```bash
cp .env.example .env      # set LINKUP_SESSION_SECRET at minimum
make run                  # http://127.0.0.1:3464
```

For local work without an identity provider, set `LINKUP_DEV_MODE=true`. In that
mode every request without a cookie is treated as an administrator, so the
server **refuses to start unless bound to loopback**. That guard is deliberate.

With Docker:

```bash
docker compose up -d
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for production: reverse proxy, OIDC provider
setup and the hardening the compose file already applies.

## Configuration

| Variable | What it does | Default |
|---|---|---|
| `LINKUP_PORT` | Port to listen on | `3464` |
| `LINKUP_HOST` | Bind address | `0.0.0.0` |
| `LINKUP_PUBLIC_HOST` | Public hostname, used for origin checks and canonical URLs | `localhost:3464` |
| `LINKUP_DEFAULT_DOMAIN` | Domain used for generated short links | value of `PUBLIC_HOST` |
| `LINKUP_SESSION_SECRET` | 32+ characters. Sessions reset on restart without it | *(ephemeral)* |
| `LINKUP_DB_PATH` | SQLite file | `./data/linkup.db` |
| `LINKUP_OIDC_ISSUER` | The issuer. The discovery document is derived from it | `""` |
| `LINKUP_OIDC_INTERNAL_BASE` | Optional: internal address for server-to-server calls to the provider | `""` |
| `LINKUP_OIDC_CLIENT_ID` / `_SECRET` | Client credentials | `""` |
| `LINKUP_OIDC_REDIRECT_URI` | Public callback URL | `http://localhost:3464/auth/callback` |
| `LINKUP_ENROLL_URL` | Where someone without an account is sent | `""` |
| `LINKUP_ACCOUNT_URL` | Where someone manages their account at the provider | `""` |
| `LINKUP_OIDC_PROVIDER_NAME` | What the sign-in button calls your provider | `your provider` |
| `LINKUP_ADMIN_GROUP` | Provider group whose members administer. Preferred | `""` |
| `LINKUP_REQUIRED_GROUP` | Current UserInfo group required for all authenticated access | `""` |
| `LINKUP_ADMIN_USERS` | Username fallback. Ignored when a group is set | `""` |
| `LINKUP_ALLOW_PRIVATE_TARGETS` | Allow shortening to reserved ranges. Off by default | `false` |
| `LINKUP_QRFORGE_URL` | QR-Forge handoff destination | `https://qr.kaicorplabs.com` |
| `LINKUP_DEV_MODE` | Local development only. See the warning above | `false` |

## Security

Reports go through a [private advisory](https://github.com/Ulzuhan/linkup/security/advisories/new);
the scope and the design constraints worth knowing before testing are in
[SECURITY.md](SECURITY.md).

Briefly: webhook destinations are validated when stored and again before every
delivery, on resolved addresses rather than hostnames, and the outbound client
does not follow redirects. API keys are stored as SHA-256 hashes. PINs use
bcrypt with a per-link attempt budget.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: `make test`, `gofmt -l .` must
print nothing, commits follow Conventional Commits, and anything that would need
to identify a visitor needs a different design rather than an exception.

## License

MIT. See [LICENSE](LICENSE).
