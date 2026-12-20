# ADR 0006 · Personal click reports and A/B revisions

- Status · Accepted for supervised deployment
- Date · 2026-12-20

## Scope

Owners can read reports for their current collection, a folder, their
favorites or one short address. Membership follows the current library.
Moving a link changes which selection includes its history. Administrator
sessions use the same owner filter. The only visitor-side operation is the
admission already described in [ADR 0003](0003-admitting-redirects.md).

Reports describe accepted redirects. A person can trigger several. An A/B
share measures assignments to a destination. LinkUp receives no conversion
signal. Recognized previews, HEAD, prefetches, rejected requests and draft
simulations have no daily effect. A verified PIN uses the primary target and
has no A/B assignment.

## Writes and privacy

The upgrade from v0.11.0 adds three tables in one transaction.

- `link_measurement` records the link's coverage start and the lifetime
  count accounted for by this writer. Migration seeds it from the existing
  counter. Creation starts a checkpoint in the link transaction.
- `link_splits` stores a per-link revision, start and optional end in Unix
  seconds, and a list of names and weights. A partial unique index permits
  one active configuration. Destination URLs are excluded. Changing the
  allocation, order, variant names or destinations closes the previous
  revision and opens a new one in the same transaction as the edit.
  Disabling closes it. Saving an identical split preserves its revision.
- `link_daily_clicks` groups positive counts by link ID, UTC midnight,
  revision and variant. Revision zero and an empty name represent clicks
  with no assignment. An index by day supports bounded deletion.

Foreign keys cascade when the link itself is deleted. The original link
row and `link_variant_history` remain authoritative for lifetime totals.
The active and retired amounts are already included in the link total.
They can span several configurations under the same name. See
[ADR 0005](0005-destination-editor.md) for name reuse.

The guarded update checks the remaining budget and expiry inside SQLite.
Its returned Unix timestamp anchors the UTC day. Admission, last click,
variant, checkpoint and daily counts commit together under the existing
writer lock. A failure rolls the transaction back and withholds the
redirect. Only after commit can the cache publish the increment and the
last-click event be scheduled. The cost is two additional statements on
the write path. Check latency with concurrent reports and redirects.

The tables add no visitor IP, user agent, referrer, cookie, fingerprint,
visitor ID or individual event row. Link titles, addresses, folder names
and variant names can still be sensitive. Treat exports accordingly.

## Reading a consistent window

`GET /api/library/analytics` accepts a signed-in session or an authorized
API key. It has a separate read allowance of 120 requests per minute per
subject. For a brief 429 the client waits for the server's requested
delay and retries once within the original deadline. Navigation cancels
that pending read. An authentication failure clears the displayed report.
Responses carry `Cache-Control: private, no-store`.

| Parameter | Values |
| --- | --- |
| `days` | 7, 30 (default) or 90 |
| `scope` | `all` (default), `fav`, `0` for unfiled, or an owned folder ID |
| `link` | Optional link ID in the selected scope |

The server rejects invalid or duplicate filters, requires an authenticated
subject and returns 404 for a link outside the selection. A read-only WAL
snapshot supplies folder counts, the daily series, short addresses, titles,
states, lifetime and window totals, trends and split data. Reading does
not acquire the redirect mutex or open a short link. The browser downloads
the analytics bundle only on the authenticated report page. Search and
sorting operate on that snapshot. CSV is generated in the browser with
quoted text and protection against formula interpretation. Search input
is kept out of requests, URLs and browser storage.

The `daily` array goes from the start of the comparison window to
yesterday, oldest first. Each half contains `days` entries. `today` and
`firstDay` are UTC midnights in Unix seconds. `todayClicks` is reported
separately. The previous window is comparable only when both halves are
fully measured. The UI treats an unknown day as a gap and exports an empty
CSV cell. A measured day without traffic is zero. A partial window uses
only complete measured days for the average. Before any complete day is
available the ranking uses explicitly labeled lifetime totals.

A link measured from creation contributes zero before it existed within
an older collection. An existing link with unknown earlier traffic limits
the whole selected series to shared coverage. A narrower selection may
therefore have more complete days. Reporting never reconstructs dates from
a total or a last-click timestamp. Two revisions can share a UTC day, even
a timestamp. Each click belongs to one revision. CSV includes the revision
to distinguish these rows.

## Retention, upgrades and return

Keep two complete 90-day windows and the unfinished UTC day. A background
task at startup and at each UTC midnight trims expired daily detail and
closed configurations in batches of 500. It leaves open configurations,
archived counters, link totals, last-click timestamps, favorites, sessions
and key revocations in place. Readers apply the window even before cleanup
finishes. Verify free space, backup growth and retention with the expected
workload before activation.

Use a single application writer. Verify the v0.11.0 baseline, keep a
consistent private backup and compare the previous tables at handoff.
The initial migration adds three tables and two indexes. It seeds the
checkpoints and active weights with no historical daily rows. The image
rehearsal verifies the prior DDL against its pinned source and schema,
then requires the full new schema after migration and after binary return.

Return to the verified older binary over the current database if needed.
An old writer can still serve links, enforce budgets and update lifetime
counts. If a checkpoint differs on re-entry, a new coverage boundary
applies to that link. Earlier incomplete periods remain in lifetime
totals. Affected selections resume full daily coverage after the new
boundary. Unaffected links retain their own coverage. Daily detail cannot
be reconstructed for traffic or edits made by the older version, so
defer experiment changes during a return. Keep the current database to
preserve intervening writes, sessions and revocations.
