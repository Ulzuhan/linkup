import type { Key } from "./i18n";
export const columnNames = [
  "target_url",
  "slug",
  "title",
  "max_clicks",
  "pin",
  "expires_at",
] as const;
export type Field = (typeof columnNames)[number];
export type Options = {
  columns?: Partial<Record<Field, number>>;
  aliases?: Record<number, string>;
  keep_repeats?: boolean;
  folder?: string;
};
export const categories = ["total", "ready", "duplicate", "conflict", "error"] as const;
export type Category = (typeof categories)[number];
export type Row = {
  number: number;
  slug: string;
  url: string;
  title: string;
  removed?: number;
  protected?: boolean;
  paused?: boolean;
  remaining?: number;
  expires?: number;
  routes?: boolean;
  category: Exclude<Category, "total">;
  reason?: string;
};
export type Review = {
  headers: string[];
  fixed?: Field[];
  columns: Partial<Record<Field, number>>;
  token?: string;
  separator: string;
  rows: Row[];
  ready: number;
  count: number;
};
export type Result = {
  total_created: number;
  total_skipped: number;
  undo_until: number;
  undone?: boolean;
  removed?: number;
  kept?: number;
};
export const messages: Record<string, Key> = {
  domain: "badDomain",
  missing: "emptyURL",
  destination: "badURL",
  title: "badTitle",
  ended: "ended",
  status: "badState",
  redirect: "badRedirect",
  expiry: "badDate",
  limit: "badLimit",
  pinLength: "pinLength",
  pinMissing: "badPIN",
  tags: "badTags",
  rules: "badRules",
  width: "badFields",
  alias: "badAlias",
  taken: "taken",
  repeatedAlias: "repeatedAlias",
  inLibrary: "inLibrary",
  inFile: "inFile",
};
export const example = `target_url,slug,title,max_clicks,expires_at,pin,status
https://example.org/guides?utm_source=newsletter,atlas-guide,Atlas,100,,,active
https://example.org/studio,north-studio,North Studio,,,,active
https://example.org/press,press-kit,Press Kit,,,,paused
https://example.org/guides,guide-copy,Atlas,,,,active
https://example.org/store,atlas-guide,Store,,,,active
https://example.org/launch,launch,Launch,12x,,,active
https://example.org/camp,camp,Camp,,2020-01-01T00:00:00Z,,active
https://example.org/annual,annual,Annual Review,25,,,active
`;
export const template = example.split("\n").slice(0, 2).join("\r\n") + "\r\n";
export const safeCell = (value: string) => {
  const safe = /^\s*[=+\-@＝＋－＠]|^[\r\n\t]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
};
export function issues(review: Review, labels: Record<Key, string>, row: string) {
  // Even an invalid alias may contain private text. Row numbers and reasons
  // are enough to locate these records in the original spreadsheet.
  return (
    "\ufeff" +
    [
      [row, labels.reason],
      ...review.rows
        .filter((r) => r.reason)
        .map((r) => [String(r.number), labels[messages[r.reason!] ?? "invalid_csv"]]),
    ]
      .map((cells) => cells.map(safeCell).join(","))
      .join("\r\n") +
    "\r\n"
  );
}
export function download(data: string | Blob, name: string) {
  const blob =
    typeof data === "string" ? new Blob([data], { type: "text/csv;charset=utf-8" }) : data;
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 30000);
}
export const selection = (review: Review, skip: Set<number>) =>
  review.rows.filter((r) => r.category === "ready" && !skip.has(r.number));
export function upload(file: File, options: Options, review?: Review, skip?: Set<number>) {
  const data = new FormData();
  data.append("file", file);
  data.append("options", JSON.stringify(options));
  if (review?.token) {
    data.append("token", review.token);
    data.append("skip", JSON.stringify([...(skip ?? [])].sort((a, b) => a - b)));
  }
  return data;
}
export const fields: Record<Field, Key | "title" | "pin"> = {
  target_url: "target",
  slug: "slug",
  title: "title",
  max_clicks: "limit",
  expires_at: "expiry",
  pin: "pin",
};
export async function transfer<T>(
  action: "preview" | "confirm" | "undo",
  file: FormData | string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/links/bulk-import/" + action, {
    method: "POST",
    body: file,
    signal,
    cache: "no-store",
    redirect: "error",
    headers: typeof file === "string" ? { "Content-Type": "application/json" } : undefined,
  });
  if (res.status === 401) throw Error("session");
  if (res.status === 413) throw Error("file_too_large");
  if (res.status >= 500) throw Error("uncertain");
  const data = await res.json();
  if (!res.ok)
    throw Error(
      data.error === "import_busy"
        ? "import_busy"
        : res.status === 429
          ? "rate"
          : data.error || "failed",
    );
  return data;
}
