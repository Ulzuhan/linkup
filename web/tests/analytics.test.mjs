import test from "node:test";
import { requestReport } from "../src/analytics/request.ts";
import assert from "node:assert/strict";
import {
  analyse,
  breakdown,
  csv,
  dateKey,
  delta,
  lifetime,
  rank,
  share,
  shortURL,
} from "../src/analytics/analytics.ts";
import { languages, words } from "../src/analytics/i18n.ts";

const day = 86400;
const today = Date.UTC(2028, 2, 1) / 1000;
const entry = {
  id: "one",
  domain: "go.example",
  slug: "Shop",
  title: "Papetería",
  clicks: 10,
  lifetime: 112,
  previous: 12,
  breakdown: { active: 15, retired: 4 },
};
const report = {
  links: [entry],
  today,
  todayClicks: 3,
  firstDay: today - 14 * day,
  daily: [1, 1, 2, 3, 1, 3, 1, 0, 1, 0, 3, 2, 3, 1],
};

test("periods close at midnight UTC and reconcile to the original lifetime", () => {
  const r = analyse(report, 7, true);
  assert.equal(r.origin, today - 14 * day);
  assert.equal(dateKey(today - day), "2028-02-29");
  assert.equal(r.comparable, true);
  assert.equal(r.past, 12);
  assert.equal(r.total, 10);
  assert.equal(r.best.day, 10);
  assert.equal(r.average, 10 / 7);
  assert.equal(r.earlier, 87);
  assert.equal(r.today + r.earlier + r.earlierOnline + r.total, r.allTime);
  assert.equal(r.allTime, 112);
  assert.deepEqual(lifetime(entry), { total: 112, active: 15, archived: 4, other: 93 });
  assert.equal(delta(0, 0), 0);
  assert.equal(delta(9, 0), "fresh");
  assert.equal(delta(0, null), null);
  assert.equal(share(0, 0), null);
});

test("blank, partial and zero periods are not interchangeable", () => {
  const partial = analyse(
    { ...report, firstDay: today - 6 * day, daily: [...Array(8).fill(null), 1, 0, 3, 2, 3, 1] },
    7,
    true,
  );
  assert.equal(partial.total, 10);
  assert.equal(partial.average, 10 / 6);
  assert.equal(partial.timeline[0].count, null);
  assert.equal(partial.timeline[2].count, 0);
  assert.equal(partial.comparable, false);
  assert.equal(partial.rows[0].prev, null);
  for (const n of [7, 30, 90]) {
    const l = { ...entry, clicks: 0, previous: 0 };
    const fresh = analyse(
      { ...report, links: [l], daily: Array(2 * n).fill(null), firstDay: today + day },
      n,
      true,
    );
    assert.equal(fresh.average, null);
    assert.equal(fresh.best, null);
    assert.equal(fresh.measured, false);
    assert.equal(fresh.earlier, 109);
    const quiet = analyse(
      { ...report, links: [l], daily: Array(2 * n).fill(0), firstDay: today - 2 * n * day },
      n,
      true,
    );
    assert.equal(quiet.comparable, true);
    assert.equal(quiet.average, 0);
    assert.equal(quiet.best, null);
  }
});

test("use lifetime only for the ranking before the first full day", () => {
  const links = [
    { ...entry, clicks: 0 },
    { ...entry, id: "two", lifetime: 340, clicks: 0 },
  ];
  const initial = analyse(
    { ...report, links, firstDay: today + day, daily: Array(14).fill(null) },
    7,
    false,
  );
  assert.deepEqual(
    initial.rows.map((r) => r.displayCount),
    [340, 112],
  );
  assert.deepEqual(
    rank(initial.rows, "", "infrequent", "es").map((r) => r.displayCount),
    [112, 340],
  );
  assert.equal(initial.rows[0].clicks, 0);
  assert.equal(initial.total, 0);
  const quiet = analyse(
    { ...report, links, firstDay: today - day, daily: [...Array(13).fill(null), 0] },
    7,
    false,
  );
  assert.deepEqual(
    quiet.rows.map((r) => r.displayCount),
    [0, 0],
  );
});
test("revisions preserve same-day weight changes, including a fallback split", () => {
  const a = today - 2 * day + 1587;
  const v = (left, right, clicks) => [
    { name: "A", weight: left, clicks },
    { name: "B", weight: right, clicks: 0 },
  ];
  const link = {
    ...entry,
    splits: [
      { revision: 1, startedAt: today - 9 * day, endedAt: a, variants: v(3, 1, 2) },
      { revision: 2, startedAt: a, endedAt: a, variants: v(1, 3, 3) },
      { revision: 3, startedAt: a, endedAt: null, variants: v(0, 0, 5) },
    ],
  };
  const stats = analyse({ ...report, links: [link] }, 7, true);
  const stages = breakdown(link, stats);
  assert.deepEqual(
    stages.map((s) => s.total),
    [2, 3, 5],
  );
  assert.deepEqual(
    stages.map((s) => s.current),
    [false, false, true],
  );
  assert.deepEqual(
    stages.map((s) => s.rows[0].weight),
    [75, 25, 50],
  );
  assert.deepEqual(stats.changes, [12]);
  assert.equal(stats.tests.length, 1);
});
test("short links are exact by domain and case-sensitive slug, text is accent insensitive", () => {
  const rows = [
    entry,
    { ...entry, id: "two", slug: "shop" },
    { ...entry, id: "three", domain: "a.example" },
    { ...entry, id: "four", slug: "Shop-2", title: "Straße" },
  ].map((link) => ({ link, clicks: 4, prev: null }));
  assert.equal(shortURL(entry), "go.example/Shop");
  const find = (q) => rank(rows, q, "popular", "de").map((r) => r.link.id);
  assert.deepEqual(find("https://GO.example/Shop?ref=none"), ["one"]);
  assert.deepEqual(find("https://go.example/shop#abc"), ["two"]);
  assert.deepEqual(find("a.example/Shop/"), ["three"]);
  assert.deepEqual(find("go.example/SHOP"), []);
  assert.deepEqual(find("papeteria"), ["one", "two", "three"]);
  assert.deepEqual(find("STRASSE"), ["four"]);
});
test("CSV distinguishes missing values and escapes delimiters, line breaks and formulas", () => {
  assert.equal(csv([[null, 0, "a,b", '"q"', "x\ny"]]), '\uFEFF,0,"a,b","""q""","x\ny"\r\n');
  for (const value of ["=1+1", " +7", "\t-1", "@a", "\u200b=7", "\rabc", "＝3"]) {
    assert.equal(csv([[value]]), "\uFEFF\"'" + value + '"\r\n');
  }
});
test("analytics copy is complete across all four locales", () => {
  assert.deepEqual(languages, ["en", "es", "fr", "de"]);
  for (const lang of languages) {
    const t = words(lang);
    for (const [key, label] of Object.entries(t)) {
      assert.ok(label?.trim(), key + " " + lang);
      assert.doesNotMatch(label, /\bdemo\b|\bdémo\b/i);
    }
    assert.match(t.retention, /180/);
  }
});
test("honor a short read limit only once and never replay an authentication failure", async (t) => {
  let status = 429,
    delay = "1";
  const calls = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "/api/library/analytics?days=30");
    assert.equal(opts.cache, "no-store");
    assert.equal(opts.credentials, "same-origin");
    return new Response("{}", { status, headers: { "Retry-After": delay } });
  });
  const read = () => requestReport("days=30", new AbortController().signal);
  assert.equal((await read()).status, 429);
  assert.equal(calls.mock.callCount(), 2);
  for (const [s, d] of [
    [401, "1"],
    [403, "1"],
    [429, "120"],
    [429, ""],
    [429, "0"],
    [500, "1"],
  ]) {
    status = s;
    delay = d;
    const n = calls.mock.callCount();
    assert.equal((await read()).status, s);
    assert.equal(calls.mock.callCount(), n + 1);
  }
});
test("a new selection cancels a pending read retry", async (t) => {
  const calls = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}", { status: 429, headers: { "Retry-After": "5" } }),
  );
  const controller = new AbortController();
  const task = requestReport("days=7", controller.signal);
  await new Promise((done) => setImmediate(done));
  controller.abort();
  await assert.rejects(task, { name: "AbortError" });
  assert.equal(calls.mock.callCount(), 1);
});
