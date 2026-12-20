# ADR 0005 · Destination editor and click history

- Status · Accepted for supervised deployment
- Date · 2026-12-20

## Purpose

Owners need to understand which destination a visitor would reach before
they change a printed short link. Testing a real redirect could consume the
last click, send an event or change a running experiment. The editor opens
from the personal library, keeps its search and folder in place and presents
the same draft in two columns on desktop or two tabs on narrow screens.

## Draft and preview

The editor holds one draft in React. Changing the interface language, theme
or simulated visitor keeps that draft. The visitor language is independent
of the interface language. Browser Back and Escape first dismiss any nested
dialog and offer to discard unsaved work. A fresh library page can update
displayed counters while the original configuration remains the baseline
for a sparse PATCH. Printed domain and slug are immutable on edit. Existing
QR codes and copy actions refer to the published short address.

The signed-in client sends a debounced JSON POST to
`/api/library/simulate`. Its body contains draft targets, routing inputs,
weights and access conditions. A new custom alias can be checked for syntax
and reservations. The create operation enforces uniqueness in its domain.
Keep bodies out of request logs. Responses use `no-store`. The endpoint
limits the body to 256 KiB and has a separate per-subject allowance of
240 previews per minute. It does not consume the write budget.

The preview runs the Go cleaner and route selection engine without opening
a stored link, requesting a target or invoking the public redirect and PIN
handlers. It returns field errors, cleaned URLs, removed parameters, a
state and the winning rule identifier. The identifier distinguishes two
rules that lead to the same URL. Out-of-date replies cannot replace the
latest result. A failed preview offers a retry while the draft stays open.

1. A paused, expired or exhausted draft returns that condition, in order.
2. A protected draft models a PIN prompt. A successful challenge leads
   to the primary destination, as in the public PIN flow. Only a hypothetical
   success is available for an existing PIN. A new PIN and its test input
   are compared in the current tab. Only explicit saving sends a replacement
   PIN to the write endpoint. Preview success grants no real access.
3. An A/B experiment can show a selected branch or draw a weighted sample.
4. Otherwise the device rule precedes an exact locale match, its base
   language and the primary destination.

A simulation describes the submitted snapshot. A live visit still enforces
the current stored configuration and counters at admission. The public
`/preview/<slug>` route keeps its separate privacy and eligibility rules.

## Saving and retaining counts

Creation and edits continue to use `POST /api/links` and
`PATCH /api/links/{id}`. The editor omits unchanged values, preserves
Unix-second expiry timestamps and never writes click counts, archived
rows, the owner or simulated visitor attributes.

The existing API uses variant names as counter identities. A retained name
keeps its counter even if its weight or URL changes. A removed or renamed
variant with clicks is archived under its old name. Reusing that name starts
a new active counter. Repeated retirements of the same name accumulate in
one historical row. The link total already includes archived clicks and
may also include visits outside experiments.

`link_variant_history` has only a link ID, name and positive aggregate
count. Its primary key is the pair of link ID and name. The foreign key
cascades when the owner deletes the link. The service acquires the same
state lock used by real visits, reads current counters, and commits archival
and configuration together before publishing to the cache. A failed write
leaves both unchanged. A single query inside the library page transaction
includes `variant_history` for visible links of the current subject. The
table stores neither targets nor visitor identifiers.

## Return and verification

The additive migration leaves existing links, favorites, sessions, keys
and revocations untouched. There is no historical backfill. Counts already
lost before this version cannot be reconstructed from link totals.
The migration review compared the schema to v0.10.0. The only new object
is the archive table. Repeating the migration leaves existing rows,
indexes and archived counts unchanged. The composite key allows identical
names on different links. Foreign keys are enabled on each connection.
Zero, negative, non-integer and orphan counts are rejected.

Before activation, check the current schema and the signed return image.
Keep a consistent copy at handoff. Compare the live links, active variants,
counts, last click times and favorites with the copy. A new archive starts
empty. Never add its counts to the existing link total.

Rehearse on synthetic data with one writer at a time. Compare all existing
rows before and after migration, exercise concurrent redirects during a
variant edit and verify the archived and active breakdown against a known
total. Reopen the same database with v0.10.0 and then the candidate.
v0.10.0 can read and serve links with the extra table present. It cannot
display the archive or archive future edits, so defer experiment edits
while using that version. Returning to an older database snapshot could
discard recent clicks or revocations.
