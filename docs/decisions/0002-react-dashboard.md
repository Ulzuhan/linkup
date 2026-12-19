# React workspace inside the LinkUp binary

The interactive pages share React components, translations and draft state.
Go handles authentication, validation, persistence, QR generation and every
redirect. Public preview, PIN and error pages keep a native HTML fallback.
The language menu updates the document and publishes a locale change without
navigating away. The public URL example runs entirely in the browser. The
authenticated editor asks the existing Go endpoint for its actual preview.

The dashboard now uses the bundled Lucide icons described in [ADR 0004](0004-link-library.md) alongside React and React DOM. TypeScript checks the model
and labels. esbuild bundles the app with the production runtime and license
notices. Keeping the generated asset in Git means the Go build, release
comparison and container build work without a JavaScript installation. The
trade-off is a generated diff with each UI change. The existing asset hash
invalidates cached scripts and styles.

Use Node 24 or later to change the UI. From the repository root run

```sh
cd web
npm ci
npm run typecheck
npm test
npm run build
cd ..
go test -race ./...
```

Include the updated `internal/web/static/js/app.js` with its sources. Review
the source and lockfile, then rebuild and check the generated asset for drift.
The preview proxy used for local design review is outside the binary.
