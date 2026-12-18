# ADR 0003 · Account for a redirect before disclosing the destination

- Status · Proposed for local review
- Date · 2026-12-18

## Problem

Two requests could both read one remaining click. The old handler sent both
redirects before a background task incremented each counter. The same window
existed after checking a PIN. Unfurl requests could spend a link before its
recipient arrived.

## Decision

An accepted redirect is a committed admission through LinkUp. A request can
disconnect after that point. This counter cannot prove that the destination
loaded or that a particular person visited it.

`LinkService.Open` orders the cached lookup, routing choice, conditional SQL
update and publication of the new snapshot with owner edits and deletions.
SQLite checks the current count, state, expiry and budget in the write.
A successful write increments the total, records Unix seconds and persists
any selected A/B counter together. Only the final accepted click schedules
the existing `link.self_destructed` event. Delivery is still best effort
and can retry. A failed write withholds the destination. Storage failure
returns 503. A paused, expired or depleted link returns 410.

A cold custom domain must consult SQLite before using a default alias.
Otherwise a warm root alias could override a legitimate custom link after
a restart or eviction. The installation still requires a single application
writer. The cache is local to that process.

PIN comparisons are serialised per link, outside the global writer lock.
After bcrypt, the same link ID and PIN hash must still apply. Browser forms
opt into a same-origin confirmation with an immediate GET navigation and a
fallback link. A cross-origin redirect directly after a form POST may be
blocked by `form-action 'self'`. The continuation transmits neither the PIN
nor a referrer to the destination. Existing direct POST clients retain the
configured 301 or 302. A PIN link still uses only its main destination.

## Read-only requests

- HEAD checks availability and sends neither a destination nor a body.
- Recognised prefetch and prerender hints get 204. Recognised preview agents
  get a generic card with no link metadata or automatic navigation. These
  replies do not call the identity provider, select a variant or write a click.
- The explicit `/preview/{slug}` page shows the main destination of a live,
  unprotected link. A click limit reduces that information to the host.
  A protected link requires its PIN and an ended link reveals no destination.
- A plain GET remains a normal visit. Hints cannot distinguish every automatic
  request. These rules do not provide authentication or prevent someone from
  copying the final URL once they have obtained it.

## Trade-offs

One local write is on the response path. This gives up some latency to keep
a reliable limit and removes a growing queue of unconfirmed increments. The
cache lookup benchmark measures only lookup. Compare HTTP latency and
throughput through the point where counts have settled, including parallel
last-click tests, with separate synthetic stores. No schema change or backfill
is required. Existing historical counts are kept as recorded.
