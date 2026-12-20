import test from "node:test";
import assert from "node:assert/strict";
import {
  initialDraft,
  clientErrors,
  previewInput,
  defaultVisitor,
  saveValues,
  languageName,
  priorityNote,
  validTag,
  percent,
  ruleKeys,
} from "../src/editor/draft.ts";
import { languages, words, messages } from "../src/editor/i18n.ts";

const stored = {
  id: "immutable-id",
  slug: "printed",
  domain: "links.example.org",
  target_url: "https://site.example/root",
  title: "Existing",
  has_pin: true,
  is_active: true,
  folder_id: "folder",
  tags: ["Docs", "A, B"],
  ios_url: "https://site.example/ios",
  android_url: "https://site.example/android",
  locale_routing: { "pt-br": "https://site.example/br", fr: "https://site.example/fr" },
  ab_variants: [
    { name: "Green", weight: 3, click_count: 123, target_url: "https://site.example/green" },
    { name: "Orange", weight: 2, click_count: 22, target_url: "https://site.example/orange" },
    { name: "Blue", weight: 1, click_count: 31, target_url: "https://site.example/blue" },
  ],
  variant_history: [{ name: "Red", click_count: 71 }],
  redirect_type: 301,
  max_clicks: 500,
  click_count: 247,
  expires_at: 1987654321,
};

test("all four editor dictionaries preserve every placeholder", () => {
  assert.deepEqual(new Set(languages), new Set(["es", "en", "fr", "de"]));
  const keys = (s) => (s.match(/\{\w+\}/g) || []).sort();
  for (const [name, set] of Object.entries(messages)) {
    assert.equal(set.length, 4);
    for (const copy of set) {
      assert.ok(copy.trim(), name);
      assert.deepEqual(keys(copy), keys(set[0]), name);
    }
  }
  for (const lang of languages) {
    const t = words(lang);
    assert.equal(languageName("", t, lang), t.other);
    assert.equal(languageName("es", t, lang), t.es);
    assert.ok(languageName("pt-br", t, lang).length);
  }
});

test("simulation never submits a saved identity, PIN, notes or per-variant counters", () => {
  const d = { ...initialDraft(stored), title: "personal", pin: "new secret" };
  const v = { ...defaultVisitor(d, "fr"), pick: "v2", granted: true };
  const body = previewInput(d, v, true);
  assert.equal(body.slug, "");
  assert.equal(body.pick, "v2");
  assert.equal(body.targets.v2, stored.ab_variants[2].target_url);
  assert.equal(body.targets["lang-pt-br"], stored.locale_routing["pt-br"]);
  assert.deepEqual(body.weights, [3, 2, 1]);
  for (const token of [
    "personal",
    "new secret",
    "printed",
    "immutable-id",
    "Green",
    "Red",
    "Docs",
    "folder",
    "click_count",
  ])
    assert(!JSON.stringify(body).includes(token), token);
  const off = previewInput({ ...d, ab: false }, v, true);
  assert.deepEqual(off.weights, []);
  assert.equal(off.pick, "");
  assert(!("v2" in off.targets));
});

test("a title-only PATCH preserves printed addresses, seconds, tags, protection and all click data", () => {
  const d = initialDraft(stored);
  assert.deepEqual(saveValues(d, stored), {});
  assert.deepEqual(saveValues({ ...d, title: "Edit" }, stored), { title: "Edit" });
  assert.deepEqual(saveValues({ ...d, protected: false }, stored), { pin: "" });
  assert.deepEqual(saveValues({ ...d, pin: "replacement" }, stored), { pin: "replacement" });
  assert.deepEqual(saveValues({ ...d, paused: true }, stored), { is_active: false });
  assert.deepEqual(saveValues({ ...d, ab: false }, stored), { ab_variants: [] });
  assert.deepEqual(saveValues({ ...d, until: 0, limit: "" }, stored), {
    expires_at: 0,
    max_clicks: 0,
  });
  const changed = saveValues({ ...d, variants: d.variants.slice(0, 2) }, stored);
  assert.deepEqual(
    changed.ab_variants,
    stored.ab_variants
      .slice(0, 2)
      .map(({ name, target_url, weight }) => ({ name, target_url, weight })),
  );
});

test("a new link can select a domain, relative or custom expiry, or use automatic aliases", () => {
  const d = initialDraft(undefined, "folder");
  d.targets.main = "example.org/guide?utm_source=book";
  assert.deepEqual(saveValues(d), {
    url: d.targets.main,
    title: "example.org",
    folder_id: "folder",
  });
  const manual = saveValues({
    ...d,
    domain: "go.example",
    slug: "reference",
    hours: 24,
    until: 1999995999,
    limit: "20",
  });
  assert.equal(manual.domain, "go.example");
  assert.equal(manual.custom_slug, "reference");
  assert.equal(manual.expires_in_hours, 24);
  assert.equal(manual.expires_at, undefined);
  assert.equal(manual.max_clicks, 20);
  assert.equal(saveValues({ ...d, until: 1999995999 }).expires_at, 1999995999);
});

test("local validation covers variants, regional language codes, click limits and UTF-8 PIN size", () => {
  const d = initialDraft(stored);
  assert.deepEqual(clientErrors(d, stored), {});
  assert.deepEqual(clientErrors(d), { pin: "invalidPin" });
  assert.equal(clientErrors({ ...d, pin: "é".repeat(37) }, stored).pin, "invalidPin");
  assert.equal(clientErrors({ ...d, pin: "é".repeat(36) }, stored).pin, undefined);
  assert.equal(clientErrors({ ...d, limit: "-4" }, stored).limit, "limitError");
  const [a, b] = d.variants;
  const duplicate = clientErrors(
    { ...d, variants: [a, { ...b, name: " Green ", weight: 0 }] },
    stored,
  );
  assert.deepEqual(duplicate, { names: "badVariant", weights: "badWeight" });
  assert.equal(
    clientErrors({ ...d, variants: [a, { ...b, weight: Number.MAX_SAFE_INTEGER }] }, stored)
      .weights,
    "badWeight",
  );
  assert.equal(
    clientErrors({ ...d, variants: [a, { ...b, weight: 2000001 }] }, stored).weights,
    undefined,
  );
  assert.equal(
    previewInput({ ...d, variants: [{ ...a, weight: 0.3 }] }, defaultVisitor(d, "en"), true)
      .weights[0],
    0,
  );
  assert.deepEqual(ruleKeys(d), ["ios", "android", "lang-pt-br", "lang-fr"]);
  assert(validTag("pt-br") && !validTag("pt_br"));
  assert.equal(percent(d, 0), 50);
  const copy = words("de");
  assert.equal(priorityNote(d, copy), copy.pinPriority);
  assert.equal(priorityNote({ ...d, protected: false }, copy), copy.abPriority);
});
