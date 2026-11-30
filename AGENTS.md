# LinkUp agent guidance

Read `CONTRIBUTING.md`, `DEPLOYMENT.md` and `release/README.md` for this task.
Keep printed slugs, owners, Unix-second timestamps, redirect semantics and
SQLite/session/key revocations intact. Never reset live data, restore an old
database silently, read real credentials, or run two application writers against
one database. Backups include credentials and require private handling.

CI tests every candidate against the previous published release, resolved
automatically, on amd64 and arm64 (`release/README.md`). Changes under
`internal/database/` or to a contract label need a migration review and
`release/deploy.json` set to manual with a reason. Reuse the scanned OCI: the
publisher copies the tested bytes without rebuilding. The stable tag `v` +
`VERSION` is the publication authorization; creating tags and live deployment
require explicit authorization, and preparation and CI are not activation.

Use isolated branches and synthetic databases for tests. Preserve concurrent
work and the original checkout. Do not change production Compose, publish or
activate without authorization. Historical untyped OIDC keys need reissue;
never normalize a bearer owner using mutable login aliases.
