# ADR 0007 · Reviewed transfers, visitors and integrations

- Status · Candidate for local review
- Date · 2026-12-20

## Why

A file from another account or spreadsheet can contain existing aliases,
expired invitations and access restrictions. Blindly creating a link for
each line can reopen an invitation, copy tracking parameters or confuse
analytics. Personal settings should also make clear which data leaves the
application when an owner chooses a QR designer or webhook.

## Transfer protocol

The browser uses the authenticated routes below. Use a cookie or an API
key in the Authorization bearer header. Use multipart forms for uploads
and preserve the original bytes, including header and line endings.

1. POST `/api/links/bulk-import/preview` with `file` and optional JSON text
   `options`. The response includes detected columns, record numbers,
   eligibility and, if applicable, a short-lived `token`. No link is saved.
   The server needs the file to validate it. It retains only fingerprints
   of this review between requests.
2. Review or change the mapping. Columns are zero-based. Records start at
   2 after the header. Quoted line breaks stay in one record. For example,
   `{"columns":{"target_url":1,"title":0},"aliases":{"3":"guide"},"folder":"F"}`
   maps two fields and fixes an alias. Recognised PIN, expiry and budget
   columns cannot be silently dropped. A nonempty domain is rejected.
   Duplicate checks use the cleaned main destination in this account and
   file. `keep_repeats` opts in to repeated destinations. An alias collision
   never discloses another owner's destination.
3. POST `/api/links/bulk-import/confirm` with identical `file` and `options`,
   the review `token` and optional `skip` as a JSON array of record numbers.
   Only eligible selected records are created. The server repeats validation
   and checks the folder and conflicts under the writer lock. It computes
   expensive PIN hashes beforehand. Links and initial measurement records
   are inserted in one transaction. No existing link is overwritten.
4. If the connection breaks, repeat the exact confirmation, including
   the same `skip` array. A successful retry returns the recorded result.
   A stale, foreign or changed review returns 409. Check the library before
   reviewing again. A busy importer returns 429 and `Retry-After`. Oversized
   uploads return 413.
5. Within `undo_until`, POST `/api/links/bulk-import/undo` with JSON
   `{"token":"…"}`. Counts distinguish removed and retained links. An
   intervening edit, favorite or click protects the row. Undo cannot recall
   events a recipient has already processed.

Limits are 10 MiB, 10,000 records, 64 fields per record and 50 selected
protected links. Review and result receipts remain valid for at most 15
minutes each. Undo lasts five minutes. Storage is bounded in memory
(12 pending reviews per owner, 512 receipts in all, 100,000 retained record
slots). A restart invalidates receipts. Do not distribute requests across
independent writers. The legacy single POST `/api/links/bulk-import` keeps
its direct create behavior with repeated targets allowed and no undo.

## What travels in a file

Use `GET /api/links/export?scope=mine&format=portable` or `format=stats`.
An optional `folder` takes the folder ID. Both formats are personal even
for administrators. They stream from a consistent read transaction.

Portable rows include the default-host address configuration, cleaned
target, device and language routes, A/B names and weights, tags, expiry,
paused state, remaining budget and `has_pin`. A PIN or its hash is never
exported. A protected row needs a new PIN. A spent or expired row is
ineligible. New IDs and counters are assigned on import. No clicks are
backdated. Importing a legacy file subtracts used clicks from the old cap.

Statistics omit destinations, titles and routing. The issues report
contains only record numbers and explanations. Spreadsheet-sensitive
values are escaped. Treat aliases, titles and query values as confidential.
Without a format the legacy API retains original URLs and its administrative
scope. Specify `scope=mine` to restrict that API to the caller.

### Reversible titles

The portable and legacy exports append `linkup_title_encoding` after the
existing fields. `text` preserves a literal leading apostrophe and a title
cleared by the owner. Without a mapped title or an encoding marker, an
empty title still defaults to the slug. `apostrophe` tells the reader to
remove one protection prefix from a spreadsheet-sensitive title. Protection
applies to every exported cell. A title containing a carriage return uses
`json` and a JSON string so CSV line-ending normalization preserves its bytes.
The importer checks the 1,024-byte limit after decoding. An unknown encoding
or malformed protected title produces a row error in preview.

An absent or empty marker preserves the historical interpretation. For
old exports an apostrophe preceding an operator is ambiguous. The importer
treats it as protection, as before. Re-export from the updated source or
mark a known literal title as `text` before importing. An explicit mapping
to another title column ignores the original marker.

## Visitor and QR boundaries

A protected preview goes to the PIN screen. A budgeted target and legacy
URL credentials get a host-only preview. Closed links withhold the target.
A successful inline PIN check returns the selected destination once to
the requesting browser. The subsequent navigation is a GET. Back does
not replay a form. A 429 uses the existing link-wide lock and server wait
time. No automatic PIN retry occurs. A lost response may follow a committed
click, so the interface leaves the decision to try again to the visitor.

The owner QR panel loads current availability from `GET /api/links/{id}/qr`.
Its `qr.png` and `qr.svg` siblings encode the short link locally. The external
designer opens only on an explicit action using `/new?url=…&from=linkup`.
The owner can opt into `title`. A public preview never includes that field.
The static code keeps routing, click admission and future edits in LinkUp.
Anyone receiving the short URL can attempt to visit it.

## Keys and webhooks

Use `scope=mine` when listing and deleting personal keys or hooks.
`POST /api/keys` returns the generated `secret` once. To replace a client
key, issue another, switch the client, then revoke the old key. A bad bearer
credential does not fall through to a browser session.

`POST /api/webhooks` accepts a URL, event names and an optional compact
flag. The settings page starts new subscriptions in compact mode.

```json
{"url":"https://events.example.org/linkup","events":["link.created","link.expired"],"compact":true}
```

`PATCH /api/webhooks/{id}` accepts `events`, `is_active`, `compact` or
`rotate` for the owner. Use a fresh registration to change a recipient.
Store the generated `signing_secret` returned on creation or rotation
immediately. Rotation invalidates the previous key. A supplied secret is
never returned. Recipients and the SQLite database contain sensitive data.

Supported events are `link.created`, `link.deleted`, `link.self_destructed`
(the final allowed click) and `link.expired`. Expiry is checked in live
30-second windows. Historical expirations before startup are not replayed.
An import and its undo can each produce an event per affected link.
Subscription matching is scoped to the exact owner.

```json
{"event":"link.created","timestamp":1893456000,"data":{"id":"example","slug":"guide","click_count":0}}
```

Compact data includes only the ID, slug and count. Existing full-mode
subscriptions and direct API creation without `compact` retain the legacy
link payload, including destination and routing metadata. The database
stores each compact event name with a `compact:` prefix. The v0.12.0 worker
ignores these names on binary return, so it cannot substitute a full payload.

Validate `X-LinkUp-Signature` as `sha256=` followed by the hex HMAC-SHA256
of the exact body using the signing secret. Compare in constant time.
Read the event and timestamp from the signed body. The delivery identifier
in `X-LinkUp-Delivery` helps deduplicate retries. Do not use an unsigned
header as proof of authenticity.

The following delivery and retention policy applied through 0.14.1.
[ADR 0008](0008-durable-webhooks.md) supersedes it for the durable queue.

Delivery is best effort. Up to six workers handle 20,000 queued or active
link events. A request times out after five seconds. Network errors and
HTTP 408, 429 or 5xx get up to two retries with the same body and delivery
ID. A receiver must tolerate duplicates and reordering. Redirects are
refused. Pause or delete a subscription to stop subsequent attempts.
The last status, time, event and attempt count are held in memory. There
is no retained response body or durable outbox. A full queue, downtime or
a forced stop can lose notifications. The link database remains authoritative.

## Verification and return

The schema and contract labels are unchanged. The release rehearsal
compares measured and pre-measurement baselines separately. Both versions
must preserve subjects, timestamps, printed aliases, revocations and
lifetime counters. The v0.12.0 return must also record the intervening daily
visits. See [deployment notes](../../DEPLOYMENT.md) for the supervised switch.
