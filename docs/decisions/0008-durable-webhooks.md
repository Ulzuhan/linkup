# ADR 0008 · Webhook retries across restarts

- Status · Accepted
- Date · 2026-12-28
- Updates the delivery and retention policy in [ADR 0007](0007-transfers-and-integrations.md).

## Problem

In 0.14.1 a crash after a 503 loses the scheduled retry. A pause followed
by a quick resume may let an earlier delivery through. A receiver can also
apply an operation and lose the HTTP response. Retrying that operation
needs a stable identity.

## Decision

Use the existing SQLite file as an outbox. Link creation, deletion, the
last allowed click and CSV confirmation or undo commit their notifications
in the same transaction as the link change. Any insert error rolls back
the transaction. Capacity limits have a separate policy below. Network
operations never hold a SQLite transaction.

Each subscription gets its own delivery ID for a logical event. The
uniqueness constraint combines the subscription ID, event name and link
ID. For expiry the key also contains the Unix expiration second. For a
final click it contains the resulting count, so an increased budget may
reach a new limit later. The key remains effective while the receipt
exists. Registering the same endpoint twice creates separate subscriptions.

The expiry watcher commits a time cursor and the notifications together.
It checks on startup and every 30 seconds, in pages of 256 links. Initial
installation starts at the migration second. Later restarts cover only the
preceding 24 hours. A subscription must be active and established before
the expiry second. A pause or configuration change excludes older events.
Equal-second edits err on the side of withholding a historical notification.
Only eligible links still present at the check can produce this event.

## Delivery policy

- A single application writer reserves the attempt in SQLite before sending.
  Six workers can run, with at most one request per subscription. Other
  events may pass a delayed retry. Ordering is not guaranteed.
- A 2xx response confirms delivery. Transient DNS errors, transport errors,
  408, 429 and 5xx responses can be retried. The HTTP timeout is five
  seconds. The destination is checked at registration and before each
  request. Redirects are refused. Other responses end that delivery.
- At most three attempts fit within 24 hours of the event, including the
  initial request. Minimum delays are one second and 30 seconds, rounded
  up to whole Unix seconds. A longer `Retry-After` in seconds or HTTP date
  form takes precedence. A time at or beyond the deadline permits no POST.
- Startup preserves a future retry and its attempt count. An interrupted
  request consumes its reserved attempt. Resume reuses the original signed
  bytes and ID when budget remains. After an uncertain third attempt, the
  result is unconfirmed. A temporary failure to store a successful response
  retries the database write in the running process.
- Pausing, changing events or payload mode, rotating the signing key or
  changing the recipient revokes queued work. The sender rechecks eligibility
  after DNS and cancels local requests on owner operations. A pause followed
  by reactivation only enables new events. The receiver may already have
  accepted an in-flight request. A late success can still be reported.
- Deleting a subscription also deletes its queue and receipts. Ownership
  changes clear the previous owner's records. A new recipient requires a
  new subscription. Resuming or adding the same URL cannot restore old work.

## Receiver responsibilities

Verify the HMAC over the exact request bytes per ADR 0007, read the event and
timestamp from the signed body and check its age. Scope `X-LinkUp-Delivery`
to the subscription. The header helps recognise retries but is outside
the body signature. Store the ID and apply the side effect in one durable
operation. An already processed, valid request can return 2xx without applying
the side effect again. Keep that record through the retry window, allowing
for clock skew. Use a business key as well for events across old releases
or independent registrations. LinkUp cannot guarantee exactly-once effects.

## Privacy, limits and inspection

The outbox stores the original compact or full event encrypted using Go's
AES-GCM implementation with a random nonce. HKDF derives a separate key for
each subscription from the configured session secret. Installations with no
stable session secret use the subscription signing secret, which is itself
in SQLite. Keep backups private. Keep the configured session secret stable
during an upgrade. A changed key or damaged envelope fails closed when
the sender tries to open it. Rotation of a signing key cancels the old queue.

Delivery ID, event, subscription, logical event key, state, status,
counters and times remain queryable. The queue keeps no receiver response
body, visitor IP, referrer or user agent. The compact payload carries the
link ID, slug and click count. A full subscription includes sensitive
destinations and routing metadata. Store that configuration only with a
trusted recipient. Terminal transitions clear the encrypted body in the live
row. Cleanup removes terminal receipts after 24 hours. SQLite pages, WAL and
backups can retain older encrypted bytes. A stopped instance cleans expired
rows on restart.

The installation admits up to 20,000 active deliveries and 64 MiB of encrypted
payloads, whichever fills first. Capacity planning must also include indexes, receipts and WAL.
When full, the link operation can still succeed. Settings reports skipped
notifications and the last skip time for that subscription. These aggregates
reset when the subscription changes. Skipped events require reconciliation
against the library if the receiver needs them.

`GET /api/webhooks?scope=mine` includes `pending`, optional `dropped` and
`dropped_at`, and one actionable `delivery` per subscription. The next due
item takes precedence over the latest result. States are `pending`, `sending`,
`delivered`, `failed`, `expired` and `cancelled`. Times are Unix seconds. A
zero HTTP status means there is no HTTP confirmation. The response omits
signing keys, queued bodies and receiver responses.

## Migration review

This migration adds `webhook_deliveries`, `webhook_limits`,
`webhook_expiry_window`, indexes and the `invalidate_webhook_deliveries` trigger.
There is no rewrite of links, users, slugs, time units, click totals, measured
days, variant history, subscriptions, sessions or API keys. Readiness checks
the new schema, cursor, unique sender index and revocation trigger. The
previous image can operate over the same database. Its in-memory watcher
does not update the cursor. Follow the [supervised return procedure](../../DEPLOYMENT.md#webhook-outbox-and-image-return)
to avoid overlapping expiry windows. No automatic rollout is authorized.
