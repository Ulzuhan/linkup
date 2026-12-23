import test from "node:test";
import assert from "node:assert/strict";
import {
  example,
  template,
  issues,
  messages,
  safeCell,
  selection,
  upload,
} from "../src/settings/csv.ts";
import { languageCodes } from "../src/dictionary.ts";
import * as settings from "../src/settings/i18n.ts";
import * as connections from "../src/settings/connections-i18n.ts";
import * as visitor from "../src/visitor/i18n.ts";
import * as qr from "../src/library/qr-i18n.ts";
import { forgeURL, previewForgeURL } from "../src/library/qr.ts";

test("all four languages cover review reasons, visitor states, keys, hooks and QR actions", () => {
  assert.deepEqual(languageCodes, ["es", "en", "fr", "de"]);
  for (const module of [settings, connections, visitor, qr]) {
    for (const [index, lang] of languageCodes.entries()) {
      const labels = module.words(lang);
      for (const [name, translations] of Object.entries(module.labels)) {
        assert.equal(translations.length, 4, name);
        assert.ok(labels[name].trim(), name);
        assert.equal(labels[name], translations[index]);
      }
    }
  }
  for (const lang of languageCodes) {
    for (const key of Object.values(messages)) assert.ok(settings.words(lang)[key]);
    for (const key of ["pin", "expired", "spent", "paused", "preview", "wait", "offline"])
      assert.ok(visitor.words(lang)[key]);
  }
});

test("the example uses the template header and only reserved example targets", () => {
  const rows = example.trim().split("\n");
  assert.equal(rows.length, 9);
  assert.equal(template.split("\r\n")[0], rows[0]);
  for (const line of rows.slice(1)) {
    const fields = line.split(",");
    assert.equal(fields.length, 7);
    assert.equal(new URL(fields[0]).hostname, "example.org");
    assert.equal(fields[5], "");
  }
});

test("the issues report cannot contain raw cells, a title, PIN or destination", () => {
  const rows = [
    {
      number: 2,
      category: "error",
      reason: "pinMissing",
      title: "private title",
      url: "https://owner.example/claim",
      pin: "secret",
    },
    { number: 3, category: "conflict", reason: "taken", slug: "=formula" },
    { number: 4, category: "ready", url: "https://owner.example/ok" },
  ];
  for (const lang of languageCodes) {
    const t = settings.words(lang);
    const text = issues({ rows }, t, "#");
    assert.equal(text.trimEnd().split("\r\n").length, 3);
    assert.ok(text.includes(t.badPIN) && text.includes(t.taken));
    assert.doesNotMatch(text, /private title|owner\.example|secret|formula/);
  }
  for (const value of [
    "=1",
    "  +2",
    "-5",
    "@name",
    "＝1",
    " \ufeff＠cell",
    "＋1",
    "－1",
    "\tlink",
    "\nvalue",
    "\rfield",
  ]) {
    assert.ok(safeCell(value).startsWith("\"'"));
  }
  assert.equal(safeCell('A "quote"'), '"A ""quote"""');
});

test("retries use the same file and canonical row selection", () => {
  const rows = [
    { number: 2, category: "ready" },
    { number: 3, category: "error" },
    { number: 5, category: "ready" },
    { number: 12, category: "ready" },
  ];
  const review = { rows, token: "local-review" };
  const skip = new Set([12, 2]);
  assert.deepEqual(
    selection(review, skip).map((r) => r.number),
    [5],
  );
  const file = new File([example], "example.csv");
  const options = { aliases: { 2: "corrected" }, folder: "studio" };
  const preview = upload(file, options);
  assert.equal(preview.get("token"), null);
  assert.equal(preview.get("skip"), null);
  for (const drop of [skip, new Set([2, 12])]) {
    const data = upload(file, options, review, drop);
    assert.equal(data.get("token"), review.token);
    assert.equal(data.get("skip"), "[2,12]");
    assert.equal(data.get("file"), file);
    assert.deepEqual(JSON.parse(data.get("options")), options);
  }
});

test("QR-Forge receives the short URL with a separate opt-in for a private title", () => {
  const base = "https://qr.example/app/";
  const short = "https://go.example/a-1";
  const handoff = new URL(forgeURL(base, short));
  const styled = new URL(forgeURL(base, short, undefined, { lang: "fr", theme: "dark", extra: "no" }));
  assert.deepEqual(Object.fromEntries(styled.searchParams), {
    url: short, from: "linkup", lang: "fr", kc_theme: "dark",
  });
  assert.equal(forgeURL(base, short, undefined, { lang: "x", theme: "bad" }), handoff.href);
  assert.equal(handoff.pathname, "/app/new");
  assert.deepEqual(Object.fromEntries(handoff.searchParams), { url: short, from: "linkup" });
  const title = "Örbit & l’été 🧭";
  const shared = new URL(forgeURL(base, short, title));
  assert.equal(shared.searchParams.get("title"), title);
  assert.equal(shared.searchParams.get("url"), short);
  assert.equal(
    Array.from(new URL(forgeURL(base, short, "🧭".repeat(102))).searchParams.get("title")).length,
    100,
  );
});

test("public previews keep the short URL, language and theme without adding a title", () => {
  const href = "https://qr.test/new?url=https%3A%2F%2Flink.test%2Falias&from=linkup";
  const ui = { lang: "de", theme: "system" };
  assert.deepEqual(Object.fromEntries(new URL(previewForgeURL(href, ui)).searchParams), {
    url: "https://link.test/alias", from: "linkup", lang: "de", kc_theme: "system",
  });
  assert.equal(previewForgeURL("", ui), undefined);
  assert.equal(previewForgeURL("file:///tmp", ui), undefined);
});
