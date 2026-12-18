import type { Label } from "./i18n";
export type Variant = {
  name: string;
  weight: number;
  target_url: string;
  click_count: number;
};
export type Link = {
  id: string;
  slug: string;
  domain: string;
  target_url: string;
  title: string;
  folder_id?: string;
  tags?: string[];
  has_pin: boolean;
  redirect_type: number;
  expires_at?: number;
  max_clicks?: number;
  click_count: number;
  last_clicked_at?: number;
  created_at: number;
  is_active: boolean;
  ios_url?: string;
  android_url?: string;
  locale_routing?: Record<string, string>;
  ab_variants?: Variant[];
};
export type Folder = { id: string; name: string; color: string };
export type Domain = { id: string; domain: string; is_verified: boolean };
export type Clean = { clean_url: string; stripped_params: string[] | null };
export type Workspace = { links: Link[]; folders: Folder[]; domains: Domain[] };
export type Options = ReturnType<typeof options>;
export function options(link?: Link) {
  return {
    title: link?.title ?? "",
    folder_id: link?.folder_id ?? "",
    tags: link?.tags?.join(", ") ?? "",
    pin: "",
    remove: false,
    redirect_type: link?.redirect_type ?? 302,
    ios_url: link?.ios_url ?? "",
    android_url: link?.android_url ?? "",
    locales: Object.entries(link?.locale_routing ?? {}).map(([lang, url]) => ({
      lang,
      url,
    })),
    variants: link?.ab_variants ?? [],
  };
}
export function status(l: Link, now = Date.now() / 1000) {
  if (!l.is_active) return "paused";
  if (l.expires_at && l.expires_at <= now) return "expired";
  if (l.max_clicks && l.click_count >= l.max_clicks) return "spent";
  return "active";
}
export const webURL = (value: string) => {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && !!u.hostname;
  } catch {
    return false;
  }
};
export function validate(o: Options) {
  const langs = o.locales.map((l) => l.lang.trim().toLowerCase()),
    names = o.variants.map((v) => v.name.trim());
  if (
    new Set(langs).size !== langs.length ||
    new Set(names).size !== names.length ||
    langs.some((s) => !/^([a-z]{2,8})(-[a-z0-9]{1,8})*$/.test(s)) ||
    names.some((n) => !n) ||
    o.variants.some((v) => !(Number.isInteger(v.weight) && v.weight > 0)) ||
    [o.ios_url, o.android_url].some((s) => s && !webURL(s)) ||
    o.locales.some((l) => !webURL(l.url)) ||
    o.variants.some((v) => !webURL(v.target_url))
  )
    throw new Error("badRules");
}
export function fields(o: Options, old?: Link) {
  const prev = options(old);
  const body: Record<string, unknown> = {};
  for (const name of [
    "title",
    "folder_id",
    "redirect_type",
    "ios_url",
    "android_url",
  ] as const) {
    if (o[name] !== prev[name]) body[name] = o[name];
  }
  if (o.tags !== prev.tags)
    body.tags = o.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  if (o.remove) body.pin = "";
  else if (o.pin.trim()) body.pin = o.pin.trim();
  if (JSON.stringify(o.locales) !== JSON.stringify(prev.locales))
    body.locale_routing = Object.fromEntries(
      o.locales.map((l) => [l.lang.trim().toLowerCase(), l.url.trim()]),
    );
  if (JSON.stringify(o.variants) !== JSON.stringify(prev.variants))
    body.ab_variants = o.variants.map(({ name, target_url, weight }) => ({
      name: name.trim(),
      target_url: target_url.trim(),
      weight,
    }));
  return body;
}
export async function api<T>(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const upload = data instanceof FormData;
  const r = await fetch("/api/" + path, {
    method,
    cache: "no-store",
    redirect: "error",
    signal,
    headers: data && !upload ? { "Content-Type": "application/json" } : {},
    body: upload ? data : JSON.stringify(data),
  });
  if (!r.ok) {
    const msg = String((await r.json().catch(() => null))?.error ?? "");
    throw new Error(
      r.status === 401
        ? "session"
        : r.status === 429
          ? "rate"
          : /already in use|reserved system/.test(msg)
            ? "conflict"
            : /slug/i.test(msg)
              ? "badAlias"
              : /URL|destination|protocol|host|domain .*quarantined/i.test(msg)
                ? "invalid"
                : "failed",
    );
  }
  return r.json();
}
export function failure(e: unknown): Label {
  const k = e instanceof Error ? e.message : "";
  return [
    "session",
    "rate",
    "badAlias",
    "invalid",
    "conflict",
    "badDate",
    "badRules",
  ].includes(k)
    ? (k as Label)
    : "failed";
}
export async function workspace(signal?: AbortSignal): Promise<Workspace> {
  const [a, b, c] = await Promise.all([
    api<{ links: Link[] }>("links", "GET", undefined, signal),
    api<{ folders: Folder[] }>("folders", "GET", undefined, signal),
    api<{ domains: Domain[] }>("domains", "GET", undefined, signal),
  ]);
  return {
    links: a.links ?? [],
    folders: b.folders ?? [],
    domains: c.domains ?? [],
  };
}
