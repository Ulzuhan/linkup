import test from "node:test";
import assert from "node:assert/strict";
import { strings, words, number, formatDate, languages } from "../src/library/i18n.ts";
import { batchOf, noSelection, selected, toggle } from "../src/library/selection.ts";

test("library labels, dates and grouped counts work in all four languages", () => {
  for (const lang of languages) {
    const labels = words(lang);
    for (const [key, row] of Object.entries(strings)) {
      assert.equal(row.length, 4, key);
      assert.ok(labels[key]?.trim(), key);
      const slots = (value) => (value.match(/\{\w+\}/g) ?? []).sort();
      assert.deepEqual(slots(labels[key]), slots(row[0]), key);
    }
    assert.match(formatDate("2028-02-29", lang), /2028/);
    assert.match(formatDate(1900000000000, lang, true), /\d{2}:\d{2}/);
  }
  assert.deepEqual(
    languages.map((lang) => number(1000, lang)),
    ["1.000", "1,000", "1\u202f000", "1.000"],
  );
});

const one = { id: "first-id", status: "active" };
const two = { id: "second-id", status: "paused", resumable: true };
const locked = { id: "third-id", status: "paused", resumable: false };
const page = {
  found: 1000,
  matching: { active: 760, paused: 104, expired: 99, spent: 37 },
  resumable: 103,
  items: [two, locked],
};

test("explicit selection spans pages and skips paused links that have ended", () => {
  const first = toggle(noSelection, [one], true);
  const both = toggle(first, page.items, true);
  assert.equal(selected(both, one.id), true);
  assert.deepEqual(batchOf(both, page), {
    count: 3,
    active: 1,
    paused: 1,
    pageCount: 2,
    payload: { all: false, ids: [one.id, two.id, locked.id] },
  });
  assert.equal(batchOf(toggle(both, page.items, false), page).count, 1);
  assert.deepEqual(noSelection.marked, {});
});

test("select all sends just the exceptions and counts only resumable links", () => {
  const selection = toggle({ all: true, marked: {} }, [one, locked], false);
  assert.equal(selected(selection, one.id), false);
  assert.equal(selected(selection, two.id), true);
  assert.deepEqual(batchOf(selection, page), {
    count: 998,
    active: 759,
    paused: 103,
    pageCount: 1,
    payload: { all: true, except: [one.id, locked.id] },
  });
  const all = toggle(selection, [one, locked], true);
  assert.deepEqual(batchOf(all, page).payload, { all: true, except: [] });
});
