# Deploying LinkUp

Everything below uses `example.com`. Substitute your own domains — and if you
copy a URL from here into a running instance without changing it, you will be
sending your users to somebody else's identity provider.

## What you are deploying

One container. A Go binary with the dashboard templates embedded in it, an
in-memory cache, and a SQLite file on a volume. No database server, no
frontend build, no sidecar.

```
internet ──▶ reverse proxy (TLS) ──▶ 127.0.0.1:3464 ──▶ linkup ──▶ /data/linkup.db
```

The container binds to loopback on purpose. Terminating TLS and reaching the
internet is the reverse proxy's job.

## 1. Identity provider

LinkUp authenticates the dashboard with OpenID Connect. Public redirects need no
sign-in; creating and managing links does.

Create a **confidential** client with the authorization code flow and set the
redirect URI to `https://link.example.com/auth/callback`.

**One trap worth naming, because it costs an afternoon.** In Authentik, a
provider created with an empty *Grant types* list rejects the request with
`invalid_request` **before showing a login page and without recording an
event** — so it looks like nothing happened at all. Make sure
`authorization_code` (and `refresh_token`, if you want sessions to renew) are
selected. To check from outside, ask for the authorize endpoint by hand: if it
redirects to a login flow you are fine, if it bounces straight back to your
callback with `error=`, that list is empty.

**Administration by group is strongly preferred.** Emit a `groups` claim and set
`LINKUP_ADMIN_GROUP`. Revoking an administrator then means removing them from a
group — no file to edit, no restart. `LINKUP_ADMIN_USERS` exists for providers
that emit no groups and is ignored whenever a group is configured, so the two
can never disagree.

## 2. Host directories

```bash
sudo install -d -m 0700 -o 10001 -g 10001 /srv/linkup/data
```

`10001` is the unprivileged user inside the image. The directory has to be
writable by it and by nothing else.

## 3. Configuration

```dotenv
LINKUP_PUBLIC_HOST=link.example.com
LINKUP_DEFAULT_DOMAIN=link.example.com
LINKUP_SESSION_SECRET=          # openssl rand -hex 32

LINKUP_OIDC_ISSUER=https://auth.example.com/application/o/linkup/
# Optional, routes discovery, token, JWKS and UserInfo over internal network (supports RS256 and ES256):
# LINKUP_OIDC_INTERNAL_BASE=http://authentik:9000
LINKUP_OIDC_CLIENT_ID=
LINKUP_OIDC_CLIENT_SECRET=
LINKUP_OIDC_REDIRECT_URI=https://link.example.com/auth/callback
LINKUP_ENROLL_URL=https://auth.example.com/if/flow/enroll-linkup/
LINKUP_ACCOUNT_URL=https://auth.example.com/if/user/

LINKUP_ADMIN_GROUP=linkup-admins
LINKUP_REQUIRED_GROUP=linkup
LINKUP_DB_PATH=/data/linkup.db
LINKUP_QRFORGE_URL=https://qr.example.com
```

Two things to get right:

- **Quote any value containing a space** if your setup loads this file with a
  shell rather than through Docker's own parser. `KEY=two words` unquoted makes
  a shell assign `KEY=two` and then try to run `words`, and the service dies in
  a restart loop with an error that never mentions the variable.
- **Never set `LINKUP_DEV_MODE=true` in production.** In that mode with OIDC
  unconfigured, every request without a cookie is treated as an administrator.
  The server refuses to start in that combination unless bound to loopback, but
  do not rely on the guard: do not set the variable.

## 4. Pin the image and start

```yaml
image: ghcr.io/ulzuhan/linkup:0.1.0@sha256:<digest>
```

Pin by digest, not by tag. A tag can be moved by whoever publishes it. The
release workflow prints the digest in its job summary.

```bash
docker compose up -d
docker compose ps                                                   # healthy
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3464/healthz   # 200
```

The compose file in this repository already applies `read_only`, drops all
capabilities, forbids privilege escalation, caps memory and PIDs and rotates
logs. Unrotated container logs are the most common way a small self-hosted box
runs out of disk.

## 5. Reverse proxy

### Caddy

```
link.example.com {
    encode gzip
    reverse_proxy 127.0.0.1:3464
}
```

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name link.example.com;

    location / {
        proxy_pass http://127.0.0.1:3464;
        proxy_set_header Host $host;
    }
}
```

Do **not** add `X-Forwarded-For`. LinkUp does not read it, and forwarding a
visitor's address to a service that promises never to look at it only creates a
place for it to leak from.

## Session lifetime and revocation

OIDC UserInfo is consulted before authorizing each authenticated request. The
returned `sub` must match the ID token. Configure `LINKUP_REQUIRED_GROUP` for
access and `LINKUP_ADMIN_GROUP` for cookie administration. A non-empty UserInfo
group list overrides the token projection. If UserInfo has no groups or an empty
list, LinkUp uses the access JWT's groups; they remain a snapshot. Removing a
group only takes effect on the next check when fresh groups are returned or the
provider rejects the old token/session. Test that property for the installed
provider before promising immediate permission revocation. Supabase Auth
v2.197.0 UserInfo checks user/session but does not consult revoked consent, while
the account admin group-removal path only revokes consent. That path alone does
not prove immediate denial of an existing access token.

This group fallback is inherited from the signed 0.8.0 baseline. The
[separate OIDC follow-up](release/oidc-followups.md) records source evidence,
conditional impact and unmeasured runtime limits. A real permission-change
experiment is not a default requirement of the prepared deployment lane.

UserInfo errors, an unavailable provider, no usable group projection, a different
subject, expired tokens or missing local session records deny access. Each
check has a five-second request deadline; already-authorized
in-flight operations are not undone. Anonymous redirects remain independent of
the identity provider.

Sessions are kept in SQLite with AES-GCM encrypted access tokens; cookies only
carry a random record identifier and profile information, never those tokens.
On upgrade to 0.5.0 **all old OIDC cookies require a new login**. The absolute
limit remains 12 hours, but the access token's expiry is a shorter hard limit
which must be verified for each deployment. No refresh token is stored or used: sign in again when
it expires. A new login removes expired records. Protect backups as credentials;
rotation of `LINKUP_SESSION_SECRET` invalidates cookies and stored token proofs.

Register `https://link.example.com/auth/backchannel-logout` as the provider's
back-channel logout URI (an internal URL is preferable on a private OIDC
network). The endpoint accepts a signed `logout_token` form field, verifies the
issuer, client audience, signature, event, absent nonce, `iat` within five
minutes (60-second future skew), required valid expiry, and a unique `jti`. It deletes
matching `sub`/`sid` records transactionally. Replay markers survive restarts and
are pruned after ten minutes. Local logout deletes the server record too. This
signal accelerates session closure; UserInfo denial also closes access, subject
to the projection limits above. Local logout does not end the provider's SSO session.

**API-key compatibility change:** with OIDC configured, keys additionally need
the owner's latest unexpired login and live UserInfo verification on each API
request. No valid login means401; group removal requires fresh provider proof
or rejection of the old token/session to produce401.
Keys are not deleted, and do not gain group-based administrator privileges.
Unattended jobs must renew that login before its access token expires, or use a
separately designed machine-identity flow; long-lived keys alone are no longer
enough. Standalone deployments without OIDC keep their previous key behavior.

The migration only adds `oidc_sessions` and `oidc_logout_jtis` and their indexes.
It does not rewrite links or keys. A rollback to 0.4.0 restores the old security
defects, so prefer a forward fix; never mistake a binary rollback for revocation.

## Backup and restore

Use the SQLite online backup API on the host with access to the data
directory. A raw copy of the live database can miss committed WAL entries.
The runtime image does not include a shell or the SQLite CLI. Keep the
destination private since the database contains credentials.

```bash
umask 077
sqlite3 -readonly /srv/linkup/data/linkup.db ".backup /destination/linkup-$(date +%Y%m%d-%H%M%S).db"
```

Check the saved database with `PRAGMA integrity_check`. To recover from data
loss, stop the only writer, preserve the current data directory including its
WAL and SHM, and validate the backup in a separate directory. Reconcile later
edits, clicks and revocations before switching. A routine image rollback keeps
the current database.

## Personal analytics migration

The first upgrade from v0.11.0 needs manual review. Keep one application
writer on the current SQLite volume. Check the baseline schema and take a
verified, private backup at handoff. Rehearse the exact candidate and
verified return image on synthetic data before activation.

The transaction adds three tables and two indexes. It creates a measurement
checkpoint per link and opens a configuration for each running split.
It leaves the daily table empty. Existing counters cannot identify the days
on which clicks occurred. Startup and midnight cleanup remove daily rows
and closed configurations older than the last 180 complete UTC days.
Plan disk and backup space for the active links and splits. The lifetime
counters and the original variant archive are independent of this cleanup.

After migration verify readiness, foreign keys and a checkpoint for each
link. Compare link identities, owners, active states, budgets, click
totals, last click timestamps, variant counts, favorites and revocations
at the handoff boundary. Use synthetic links for redirect checks. Opening
an existing user's short URL may consume a click.

For a binary return, stop the candidate before starting the verified
previous image on the same current database. v0.11.0 can serve existing
links and advance the old counters. Daily measurement pauses until the
new version starts again. Defer A/B edits during a return. Read
[ADR 0006](docs/decisions/0006-personal-analytics.md) for gap handling.
Restoring a stale database would discard intervening writes and could
undo revocations.

## Webhook outbox and image return

This is a manual, additive SQLite migration from 0.14.1. Read
[ADR 0008](docs/decisions/0008-durable-webhooks.md) before switching.
There is one writer and no new network service. Keep the current database,
WAL, public host, stable `LINKUP_SESSION_SECRET` and subscription keys.
Restoring a database snapshot can replay previously processed messages and
revive revoked access. Treat restoration as separate disaster recovery.

1. Check the previous digest, a consistent private backup, available space
   for up to 64 MiB of live encrypted payloads plus indexes, receipts and WAL,
   and receiver support for idempotent delivery. Test active aliases and
   writes on isolated data. Use passive checks on any live instance.
2. Let open imports finish. Preview and undo receipts still live in memory.
   A 0.14.1 retry has no persistent record to import. Let its outstanding
   requests finish before switching, then stop the old writer.
3. Start only the reviewed image on the current volume. Check `/healthz`,
   foreign keys, the revocation trigger and the expiry cursor. Compare
   active aliases, owners, subscription modes, sessions, key revocations,
   lifetime totals, daily counts, pre-measurement clicks and retired variants.
   Inspect aggregate delivery states without printing endpoints or bodies.
4. A normal restart with this release requires no cursor change. An
   interrupted attempt counts against the original budget. Check the
   receiver's deduplication and the original delivery ID if a reply was lost.

### Returning to 0.14.1

Stop the candidate and start the previous verified image on the same current
file. Leave the additive tables, indexes and trigger installed. The previous
image ignores the durable queue. It still delivers new events with its own
in-memory worker. Pausing or rotating an endpoint there invalidates its
stored work via the trigger. The deadline continues while the queue is idle.

**Before switching forward again**, stop the previous writer. Its expiry
watcher cannot record which intervals it covered. If it delivered expirations,
a later scan can repeat them under new IDs. Reconcile the affected interval
with the receivers. Only when every relevant subscription confirms a
continuous interval may an operator advance the cursor to the last verified
Unix second. With the writer stopped and a verified backup, bind the
confirmed cutoff to the statement below on the current database.

```sql
UPDATE webhook_expiry_window
SET through_at = :confirmed_through
WHERE singleton = 1
  AND typeof(:confirmed_through) = 'integer'
  AND through_at < :confirmed_through
  AND :confirmed_through <= unixepoch();
```

Check the resulting cursor and unchanged pending IDs. The stop time alone
does not prove that the last interval was processed. If coverage cannot
be confirmed, keep the cursor and reconcile duplicates at the receiver using
the signed event, link ID and expiry timestamp. Never clear a queue or
replace the database as a shortcut.

## Historical transfer upgrade from v0.12.0

The original transfer update kept the v0.12.0 schema and contracts. It requires no new
hostname, DNS, provider or volume. Keep the existing public host and session
secret. Verify `LINKUP_QRFORGE_URL` points to the intended QR-Forge instance.
Review [ADR 0007](docs/decisions/0007-transfers-and-integrations.md) and check
the capacity and privacy expectations of existing webhook receivers.
Full subscriptions continue to send the historical link object. An active
expiry subscription can receive future expirations without a visitor.

Before stopping the writer, let users complete pending transfers and
allow time for webhook deliveries. Through 0.14.1, preview tokens, undo
receipts, delivery feedback and queued retries lived in memory. Check for
outstanding imports in the library before retrying them after a restart.
The current webhook policy is documented above.

Keep a private verified SQLite backup including committed WAL. Stop the
current writer before starting its replacement. Check readiness, link
identities, daily and lifetime counts, variant revisions, subscription
modes and revocations across the switch. Use isolated fixtures to test
writes and visits. A passive check must leave click counts unchanged.

For an image return, stop the candidate and run the verified v0.12.0
image against the same current database. That version still records daily
clicks. Its dispatcher ignores compact event names. Leave those subscriptions
untouched while running the older version. Preserve the current database,
including new imported links and revoked keys. Never roll it back as part
of an image return.

## Upgrading

For 0.9.3 and later, remove any old `healthcheck.test` override that runs
`wget` before changing the digest. The container now includes a native
`linkup --healthcheck` command that checks `/healthz` on the configured
port. Inheriting the image probe also supports returning to 0.9.2.

Change the digest, then:

```bash
docker compose pull && docker compose up -d
```

Schema migrations run at startup, inside `database.Open`. To roll back, put the
previous digest back — but read what the newer version's migration did first: an
applied migration does not undo itself.
# Release and CD lane

Every release is tested against the previous published release, resolved
automatically, with a return rehearsal over current SQLite on amd64 and arm64.
`release/deploy.json` declares whether the KaiCorp CD host may deploy it
unattended. See [release/README.md](release/README.md). CI and publication do
not deploy anything by themselves.

## Corrected readiness and OIDC keys (draft)

`/health` is HTTP liveness; `/healthz` checks SQLite metadata and required columns
using a fresh read-only connection and returns a generic503 on failure. It does
not test write access, free disk or full integrity. Existing healthcheck paths
remain valid. Historical OIDC API keys need reissue from a verified login because
the old rows cannot safely distinguish subject from a mutable login name.
See [the contract and limits](release/README.md).

## Weekly automatic release

The schedule targets Monday at 14:17 UTC. The first scheduled attempt
reports the approximate delay in the job summary. Check the event creation
time separately from the runner start time before retrying.

Only `release` can open a pull request. With a valid `manual` policy and a
reason in `release/deploy.json`, an image change reports `manual` and the
review instructions. A `skip` explains why there is nothing to release
automatically. Neither outcome requests a write token. An explicit dry run
still checks read access. Invalid policies and failed safety checks remain
errors. The tag check verifies the policy at the release commit and at the
checked-out tip of `main`.

`release-auto.yml` looks at what reached `main` since
the last tag. There is a release when all of this holds:

- every commit is an update that Renovate merged by itself after the required
  CI, or a pull request that only touches files that never reach the image;
- at least one changes something besides `.github/` and those files;
- none touches `release/` or persistence (`internal/database/`);
- `release/deploy.json` says `auto` and CI is green on `main`.

Then the `kaicorp-release` App opens "Preparar vX.Y.Z" with the next patch
(`VERSION` and `CHANGELOG.md`) with auto-merge on. When CI on `main` passes on that
commit, the App pushes the tag and `release.yml` publishes it like any release. The
KaiCorp CD deploys it by itself, because it is a patch.

The files that never reach the image (`OUTSIDE_IMAGE`, in
`scripts/release-auto.py`) are those that cannot change the bytes or the labels
of what is published:

- `renovate.json` and the automatic release itself: its workflow,
  `scripts/release-auto.py`, its tests and this document;
- the tests that only the `test` job of `ci.yml` runs: `**/*_test.go`, `tests/`
  and `scripts/tests/`;
- the documentation: `README.md` and `docs/`.

`ci.yml` is not on the list, because `release.yml` calls it to build the image.

A test may decide **whether** a release is published (CI on `main` must be
green), never **what** is published. Two tests hold this:

- **The final-stage test:** it checks, file by file, that none of them reaches
  the final stage of the `Dockerfile`. `go build` never compiles a `_test.go`
  file, and another test checks that no `go:embed` picks one up.
- **The build-path test:** it walks what `release.yml`, the building jobs of
  `ci.yml` and the `scanned-oci` action run, and fails if any of it is on the list.
  Jobs that only test are left out of that walk, and the test checks that they
  hand nothing to the jobs that build: no artifacts, no outputs.

A human pull request that only touches `OUTSIDE_IMAGE` does not stop the release.
Any other human commit, including a Renovate pull request merged by hand or a
commit without a pull request, stops the automatic release until the next tag: a
person prepares that release. The job stays green and says why. It goes red, and
GitHub notifies, when CI on `main` is red, a version is prepared without its tag,
a release pull request is still open, or a change touches `release/` or
persistence.

A manual run (`workflow_dispatch`) is a dry run unless `dry_run` is unticked: it
decides, tries the App token and opens nothing. The App key lives in the
`release` environment, which only `main` can use. To stop automatic releases,
`gh workflow disable release-auto.yml` and close the release pull request if one
is open.
