import test from "node:test";
import assert from "node:assert/strict";
import { demo } from "../src/demo.ts";
import { fields, options, status, validate } from "../src/model.ts";
import { messages } from "../src/i18n.ts";

test("each locale has the complete interface", () => {
  for (const strings of Object.values(messages)) {
    assert.deepEqual(Object.keys(strings), Object.keys(messages.en));
    assert.ok(Object.values(strings).every((s) => s.trim()));
  }
});
test("the browser example strips known tracking parameters and preserves repeated data and fragments", () => {
  assert.deepEqual(
    demo("example.com/book?q=first&utm_source=x&q=next&FBCLID=y#intro"),
    {
      clean_url: "https://example.com/book?q=first&q=next#intro",
      stripped_params: ["FBCLID", "utm_source"],
    },
  );
  assert.equal(demo("ftp://example.com/"), undefined);
});
test("editing a title preserves PIN, counters, routing, tags, and folder", () => {
  const old = {
    title: "Read",
    folder_id: "abc",
    has_pin: true,
    ios_url: "https://example.com/ios",
    tags: ["one", "two"],
    locale_routing: { fr: "https://example.com/fr" },
    ab_variants: [
      {
        name: "A",
        weight: 3,
        click_count: 22,
        target_url: "https://example.org",
      },
    ],
  };
  const draft = options(old);
  assert.deepEqual(fields(draft, old), {});
  assert.deepEqual(fields({ ...draft, title: "Guide" }, old), {
    title: "Guide",
  });
  assert.deepEqual(
    fields(
      {
        ...draft,
        remove: true,
        folder_id: "",
        tags: "",
        locales: [],
        variants: [],
      },
      old,
    ),
    { folder_id: "", pin: "", tags: [], locale_routing: {}, ab_variants: [] },
  );
});
test("routing refuses duplicate locales and non-web destinations", () => {
  const draft = options();
  const url = "https://example.org";
  assert.throws(() =>
    validate({
      ...draft,
      locales: [
        { lang: "fr", url },
        { lang: "FR", url },
      ],
    }),
  );
  assert.throws(() =>
    validate({ ...draft, android_url: "ftp://example.com/" }),
  );
  assert.throws(() =>
    validate({
      ...draft,
      variants: [{ name: "A", target_url: url, weight: 0 }],
    }),
  );
});
test("expiry and counts follow the Go model in Unix seconds", () => {
  const link = {
    is_active: true,
    click_count: 3,
    max_clicks: 4,
    expires_at: 201,
  };
  assert.equal(status(link, 200), "active");
  assert.equal(status(link, 201), "expired");
  assert.equal(status({ ...link, click_count: 4 }, 200), "spent");
  assert.equal(status({ ...link, is_active: false }, 200), "paused");
});

test("variant edits cannot carry stale click totals back to the server", () => {
  const draft = options();
  draft.variants = [
    { name: " A ", target_url: "https://example.com", weight: 2, click_count: 99 },
  ];
  assert.deepEqual(fields(draft).ab_variants, [
    { name: "A", target_url: "https://example.com", weight: 2 },
  ]);
});
