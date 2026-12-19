# ADR 0004 · A paginated, personal link library

- Status · Proposed for local review
- Date · 2026-12-19

## Goal

Make a thousand links easy to search, organise and share while retaining
printed short URLs, protection rules and existing accounting. Keep the Go
binary, React workspace, KaiCorp Account authentication and SQLite store.

## Read model

`GET /api/library` resolves the authenticated subject using the existing
session and API-key machinery. It always uses that subject's own collection,
including when an operator signs in. The library's CSV action requests
`/api/links/export?scope=mine`. The operator API, default CSV endpoint and
non-scripted administration page retain their previous permissions.

The query accepts `scope` (all, fav, 0 for unfiled or a folder ID), `q`,
`state` (active, paused, expired or spent), `extra` (pin, zero, soon, cap
or never), `sort` (recent, old, most, least, last, az or expiry), `page`
and `size` (25, 50 or 100). Search terms are literal, accent-insensitive
and combined with AND. The search box does not write pasted addresses to
browser history. A reverse proxy should omit sensitive query strings from
access logs. Server logs use route patterns.

One read transaction supplies scoped counts, filter membership and a
deterministic page. The overview counts statuses before applying the status
filter. Total clicks include the entire filtered set. Each of up to 14 bars
represents the cumulative count for a recent link. There is no daily visit
log. The page returns cleaned targets and editable rules and omits original
submitted addresses and PIN hashes. Known brand marks and fallback initials
are rendered locally without querying destination or favicon services.

The selection index scans a small projection per owned row, fetching address
and tag text for search. Only the requested page is expanded into full editor
records. This costs linear work per account and avoids new search indexes
or a backfill. Sorting uses creation time and a stable row order for ties.
`GET /api/links` retains the unpaged contract for existing integrations.

## Reversible actions

`POST /api/library/batch` uses the same filters, authentication and write
budget as the library. The JSON body supplies an action, a revision returned
by the view, and either `ids` or `all: true` with an optional `except` list.
The server recomputes selection membership and eligibility inside the
transaction. The revision detects change and grants no permissions. The
SQL predicates check ownership again. A change affecting the selection
returns 409. A routine click can proceed without invalidating the selection
until a budget or active filter changes.

The only batch actions are move, pause and resume. A favorite action
targets one existing link. Resuming skips exhausted and expired links.
The service updates only the selected field and modification time for
moves and pauses, and only the metadata table for favorites. The same
writer lock as the redirect path protects commit and cache eviction.
Neither UI selection nor undo writes click timestamps, counters, routing,
slugs, owners, domains, PINs or original addresses.

For a changed batch the service can return an opaque undo token. Send it as
`{"action":"undo","undo":"…"}`. A receipt records just the previous values
of affected fields and is restricted to the subject. The last reversible
operation expires after 45 seconds or a service restart. The UI offers it
in the success message. The service holds at most 64 receipts for up to
10,000 changes each. Changed fields, closed links and missing original
folders are rechecked before undo. No deleted link can be recreated from a
receipt. Individual deletion retains its existing behavior and requires
explicit confirmation in the UI.

## Migration and return review

- `link_favorites` is a new, empty, idempotently created table keyed by
  `(link_id, user_id)`. Its foreign key cascades when a link is deleted.
  The readiness probe also checks both columns. There is no rewrite,
  renumbering, copy of link targets or inference from login names.
- The links, folders, domain, session, key, webhook and logout tables keep
  their previous definition. Historical timestamps are Unix seconds.
  No credentials or production data are needed for local tests.
- A previous binary ignores the new table. Return to the previous image
  over the **current** SQLite volume with the same secrets and one writer.
  Do not replace it with a stale snapshot. The return must preserve clicks
  and revocations made after the upgrade. Reopening the candidate retains
  surviving stars.
- A local rehearsal on Apple Silicon opened a synthetic v0.9.3 database
  with 1,000 links, 760 active and 326,364 recorded clicks. Every previous
  row compared equal after first open. The candidate then admitted 24 more
  clicks alongside reversible changes. v0.9.3 and the candidate both read
  326,388 clicks after return, with matching A/B counters, PIN hashes,
  owners and revocation rows. This is a local binary rehearsal.
- `release/deploy.json` requests a supervised cut per the repository
  contract. The normal scanned-image and dual-architecture return checks
  still apply to a future release. See [the release procedure](../../release/README.md).

## Dependencies

`golang.org/x/text/unicode/norm` replaces ad hoc accent substitution in
library search. `lucide-react` supplies tree-shaken, local control icons in
place of another manually maintained set of component SVG paths. Both
notices ship under `internal/web/static/licenses/`. The Go binary embeds
the versioned stylesheet and the committed JavaScript bundle. The local
fixtures and device simulator are outside the application.
