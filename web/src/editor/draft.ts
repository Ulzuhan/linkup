import { fields, options, type Link, type Variant } from "../model.ts";
import type { Copy, Key, Lang } from "./i18n.ts";

export type Device = "desktop" | "ios" | "android";
export type Rule = "ios" | "android" | `lang-${string}`;
export type BranchID = `v${number}`;
export type DestinationID = "main" | Rule;
export type Outcome = DestinationID | BranchID;
export type Panel = "rules" | "access" | "ab" | "preferences";
export type Visitor = {
  device: Device;
  language: string;
  pick: BranchID | "";
  turn: number;
  granted: boolean;
};
export type Status = "ok" | "invalid" | "locked" | "paused" | "expired" | "spent";
export type Decision = {
  state: Status;
  winner: Outcome | "";
  clean: Partial<Record<Outcome, string>>;
  removed: Partial<Record<Outcome, string[]>>;
  errors: Record<string, Key>;
};
export type Draft = {
  title: string;
  slug: string;
  domain: string;
  targets: Record<"main", string> & Partial<Record<Rule, string>>;
  folder: string;
  tags: string;
  redirect: number;
  paused: boolean;
  pin: string;
  protected: boolean;
  until: number;
  hours: number;
  limit: string;
  clicks: number;
  ab: boolean;
  variants: Variant[];
};
export const variantCode = (i: number): BranchID => `v${i}`;
export const variantIndex = (key: BranchID) => Number(key.slice(1));
export const variantLabel = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
export const isVariant = (k: string): k is BranchID => /^v\d+$/.test(k);
export const isRule = (k: string): k is Rule =>
  k === "ios" || k === "android" || k.startsWith("lang-");
export const ruleKeys = (d: Draft) =>
  Object.keys(d.targets)
    .filter(isRule)
    .sort((a, b) => rank(a) - rank(b));
function rank(k: Rule) {
  return k === "ios" ? 0 : k === "android" ? 1 : 2;
}
export const localeKey = (tag: string): Rule => `lang-${tag}`;
export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const validTag = (s: string) => /^[a-z]{2,8}(-[a-z0-9]{1,8})*$/.test(s);
export function languageName(code: string, t: Copy, lang: Lang) {
  if (!code) return t.other;
  if (code === "es" || code === "fr" || code === "de" || code === "en") return t[code];
  try {
    const name = new Intl.DisplayNames([lang], { type: "language" }).of(code);
    if (name) return name[0].toLocaleUpperCase(lang) + name.slice(1);
  } catch {
    /* Render existing non-standard tags literally. */
  }
  return code;
}
export function prettyRule(k: Rule, t: Copy, lang: Lang) {
  if (k === "ios") return "iOS";
  if (k === "android") return "Android";
  const code = k.slice(5);
  // Keep region-specific destinations distinct even on a narrow phone.
  if (code.includes("-")) {
    try {
      return Intl.getCanonicalLocales(code)[0];
    } catch {
      return code;
    }
  }
  return languageName(code, t, lang);
}
export function priorityNote(d: Draft, t: Copy) {
  const rules = ruleKeys(d).length > 0;
  if (d.protected && (rules || d.ab)) return t.pinPriority;
  return d.ab && rules ? t.abPriority : "";
}
export function initialDraft(link?: Link, folder = ""): Draft {
  const o = options(link);
  const targets: Draft["targets"] = { main: link?.target_url ?? "" };
  if (o.ios_url) targets.ios = o.ios_url;
  if (o.android_url) targets.android = o.android_url;
  for (const { lang, url } of o.locales) targets[localeKey(lang)] = url;
  return {
    title: o.title,
    slug: link?.slug ?? "",
    domain: link?.domain ?? "",
    targets,
    folder: link ? o.folder_id : folder,
    tags: o.tags,
    redirect: o.redirect_type,
    paused: link ? !link.is_active : false,
    pin: "",
    protected: !!link?.has_pin,
    until: link?.expires_at || 0,
    hours: 0,
    limit: link?.max_clicks ? String(link.max_clicks) : "",
    clicks: link?.click_count || 0,
    ab: !!o.variants.length,
    variants: o.variants,
  };
}
export function defaultVisitor(d: Draft, lang: Lang): Visitor {
  const tag = ruleKeys(d)
    .find((k) => k.startsWith("lang-"))
    ?.slice(5);
  return {
    device: d.targets.ios ? "ios" : d.targets.android ? "android" : "desktop",
    language: tag || lang,
    pick: d.ab ? "v0" : "",
    granted: false,
    turn: 0,
  };
}
export function destination(d: Draft, k: Outcome): string {
  return isVariant(k) ? (d.variants[variantIndex(k)]?.target_url ?? "") : (d.targets[k] ?? "");
}
export function percent(d: Draft, i: number) {
  const total = d.variants.reduce((sum, v) => sum + v.weight, 0);
  return total > 0 ? (100 * d.variants[i].weight) / total : 0;
}
export function percentText(d: Draft, i: number, lang: Lang) {
  return new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 2 }).format(
    percent(d, i) / 100,
  );
}

// The saved PIN never leaves the server. A new draft PIN stays in this tab
// until an explicit save. Do not spread the draft into the preview request.
export function previewInput(d: Draft, v: Visitor, existing: boolean) {
  const targets: Partial<Record<Outcome, string>> = { ...d.targets };
  if (d.ab) d.variants.forEach((a, i) => (targets[variantCode(i)] = a.target_url));
  return {
    targets,
    slug: existing ? "" : d.slug.trim(),
    device: v.device,
    language: v.language,
    weights: d.ab ? d.variants.map((a) => (Number.isSafeInteger(a.weight) ? a.weight : 0)) : [],
    pick: d.ab ? v.pick : "",
    paused: d.paused,
    protected: d.protected,
    granted: v.granted,
    expiry: d.hours ? 0 : d.until,
    limit: Number(d.limit) || 0,
    clicks: d.clicks,
  };
}

export function clientErrors(d: Draft, link?: Link) {
  const errors: Record<string, Key> = {};
  if (
    d.protected &&
    (((!link?.has_pin || !!d.pin) && !d.pin.trim()) ||
      new TextEncoder().encode(d.pin.trim()).length > 72)
  )
    errors.pin = "invalidPin";
  if (d.limit && (!/^\d+$/.test(d.limit) || !Number.isSafeInteger(+d.limit) || +d.limit <= 0))
    errors.limit = "limitError";
  if (d.ab) {
    const names = d.variants.map((v) => v.name.trim());
    if (!names.length || names.some((n) => !n) || new Set(names).size !== names.length)
      errors.names = "badVariant";
    if (
      d.variants.some((v) => !Number.isSafeInteger(v.weight) || v.weight <= 0) ||
      !Number.isSafeInteger(d.variants.reduce((n, v) => n + v.weight, 0))
    )
      errors.weights = "badWeight";
  }
  return errors;
}

// Start from the stored values, not the simulation. A title-only edit must
// leave tags, alias, PIN, sub-minute expiry precision and routing untouched.
export function saveValues(d: Draft, link?: Link) {
  const o = options(link);
  if (d.title !== o.title) o.title = d.title.trim();
  o.folder_id = d.folder;
  o.tags = d.tags;
  o.redirect_type = d.redirect;
  o.remove = !!link?.has_pin && !d.protected;
  if (d.protected) o.pin = d.pin.trim();
  o.ios_url = d.targets.ios ?? "";
  o.android_url = d.targets.android ?? "";
  o.locales = ruleKeys(d)
    .filter((k) => k.startsWith("lang-"))
    .map((k) => ({ lang: k.slice(5), url: d.targets[k]! }));
  o.variants = d.ab ? d.variants : [];
  const body = fields(o, link);
  if (link) {
    if (d.targets.main.trim() !== link.target_url) body.target_url = d.targets.main.trim();
    if (d.hours) body.expires_in_hours = d.hours;
    else if (d.until !== (link.expires_at || 0)) body.expires_at = d.until;
    if (Number(d.limit) !== (link.max_clicks || 0)) body.max_clicks = Number(d.limit);
    if (d.paused === link.is_active) body.is_active = !d.paused;
  } else {
    const url = d.targets.main.trim();
    body.url = url;
    if (!o.title) {
      try {
        body.title = new URL(url.includes("://") ? url : "https://" + url).hostname;
      } catch {
        /* The server still checks the URL. */
      }
    }
    if (d.slug.trim()) body.custom_slug = d.slug.trim();
    if (d.domain) body.domain = d.domain;
    if (d.limit) body.max_clicks = Number(d.limit);
    if (d.hours) body.expires_in_hours = d.hours;
    else if (d.until) body.expires_at = d.until;
  }
  return body;
}
