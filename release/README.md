# Release, image return and CD lane

Every candidate is tested against the release the KaiCorp CD host will be running
when it reaches it: the previous published release, resolved automatically.

1. **Previous release.** `scripts/rollback-baseline.py` takes the highest `v0.x.y`
   tag not newer than `VERSION` that is not the commit under test. The host
   promotes releases one at a time and in order, so that is its running release.
   The successful `release.yml` run for that exact tag/commit and its signed
   attestation (source, run, attempt, digest, GitHub-hosted runner) are verified
   before anything is built. A reviewed `release/rollback.json` (version, digest,
   source, run, attempt, store contract) still overrides the resolution when an
   exact pair must be pinned by hand.
2. **Labels.** The candidate declares `org.opencontainers.image.version` from
   `VERSION`, the four contract labels (`store-contract`, `data-action`,
   `auth-contract`, `readiness-contract`) and
   `io.kaicorp.linkup.rollback-image` with that exact previous digest. The CD
   engine deploys unattended only when this label is the image it is running.
3. **Return rehearsal, on amd64 and arm64.** `scripts/image-rehearsal.py` runs
   previous -> candidate -> previous over the same synthetic current SQLite on
   each native runner: real key creation/revocation routes, a candidate-created
   key usable after the return, writes, pauses, deletes, click budgets,
   session/key/JTI revocations, readiness, OIDC discovery/login/PKCE and a
   separate stale-restore negative control. Both architectures must report the
   same previous release.
4. **CD lane.** `release/deploy.json` is `{"deploy": "auto"}` or
   `{"deploy": "manual", "reason": "..."}`. CI refuses `auto` when any contract
   label differs from the previous release, or when anything under
   `internal/database/` (schema, SQLite writer, readiness) changed since its
   source. Those changes need a migration review and a supervised cut.
5. **Publication.** The stable tag push is the authorization: `v` + `VERSION`,
   from `Ulzuhan/linkup`, after the functional CI of that exact commit. The
   publisher copies the tested and scanned bytes without rebuilding, verifies
   its own signature by source/tag/run/attempt and never moves `0.8`, `0` or
   `latest`. A version tag that already exists with another digest is refused.

Image return always runs over the current SQLite, with the same configuration
and session key and one application writer at a time. Data restore is always an
explicit manual recovery, never part of image rollback: the stale-restore
control shows that it loses new writes and revives deleted sessions and keys.
Backups contain hashed keys, encrypted access tokens, sessions and webhook
secrets and require private handling. A consistent backup includes committed
WAL. The outbox requires a stable key and a supervised cut. Before switching
forward after an image return, reconcile expirations notified by the previous
release using the [return procedure](../DEPLOYMENT.md#webhook-outbox-and-image-return).
External side effects and downtime remain outside the guarantee.
Historical 0.8.0 is incompatible with typed keys and SQLite readiness and is
never a return target.

## API key identity and compatibility

New OIDC keys created by `/api/keys` or `/settings/keys` receive a server-generated
`oidc-subject-v2:` ID and retain the verified subject as `user_id`. Authorization
looks up only that subject's unexpired login, checks UserInfo and the available group projection,
then revalidates the exact key ID/hash/owner and session after the provider
request. Group membership never elevates a key to group administrator. The
historical login migration cannot reassign typed keys to a matching mutable name.

Historical OIDC keys have no durable distinction between subject and login-name
ownership. They now fail closed and must be reissued from a verified cookie;
this includes old subject keys. Existing real-login adoption retains historical
metadata management, but does not make untyped keys usable in OIDC mode.
Standalone key authentication retains its existing behavior. No bulk bearer
migration, new DDL, broad alias access or changes to the raw secret/hash format.
Already authorized in-flight operations are not undone by later revocation.

## Liveness and readiness

`/health` is process HTTP liveness. `/healthz` is readiness and returns200 only
with `{"status":"healthy","service":"linkup","sqlite":"ready"}`. Failure is a
generic503, with no database path, SQL, rows, provider body or internal error.
Both existing routes are outside the write limiter; no printed slug is reserved
or shadowed by a new top-level `/livez` or `/readyz` alias.

Readiness records the application DB.Close lifecycle, checks the configured
regular file's original inode and opens one fresh `file:` SQLite URI with
`mode=ro`, `query_only(1)` and busy_timeout100ms. It reads schema metadata and
prepares all required table/column projections with `WHERE0`; no user rows are
read and no user data is written. It never calls the writer's Open/Migrate/Ping
path, recreates a missing file, or restores anything. SQLite WAL reader bookkeeping
may touch SHM read marks. A single global probe and a one-second context budget
bound contention; modernc Prepare/open I/O does not guarantee a hard OS I/O
deadline. This does not prove write access, free space, constraints/indexes or full
page/row integrity. Backups require separate integrity/schema checks.

## Permission projection and bootstrap rehearsal

The synthetic Go callback fixture explicitly covers bare UserInfo and empty
groups with the same signed JWT: access and cookie administration continue
using the JWT's old groups until the provider rejects the token or the local
session expires/is revoked. A fresh non-empty group list without the required
group denies access. API keys do not gain group administration in either case.
This bounds current behavior; consulting UserInfo alone does not prove fresh
group membership. Supabase Auth v2.197.0 checks JWT/user/session for UserInfo,
but does not check revoked consent in that route. The deployed account admin
path revokes consent without deleting provider sessions. This fallback is
unchanged from the signed B0 source; it is not a new B1 regression. Its
conditional impact and unmeasured runtime limits are tracked in the separate
[OIDC follow-up](oidc-followups.md). A real permission-change test is not a
default CD prerequisite. Stronger revocation guarantees need their own reviewed
contract and validation; the typed-key/readiness and deployment gates remain.

The completed first jump used signed historical B0 -> signed B1 with
forward-only recovery over current SQLite. It must not be repeated as a normal
rollback. Real key reissue is needed only when historical stored keys exist; a
zero-key aggregate is not an exhaustive inventory of external consumers or proof
of database integrity. The canceled real OIDC permissions audit is outside CD.
