export const periods = [7, 30, 90] as const;
export type Period = (typeof periods)[number];
export type Sort = "popular" | "name" | "infrequent";
export const pageSize = 12;
export type Scope = string;
type Folder = { id: string; name: string; color: string; count: number };
export type Variant = { name: string; weight: number; clicks: number };
type Revision = { revision: number; startedAt: number; endedAt: number | null; variants: Variant[] };
export type LinkData = {
  id: string;
  domain: string;
  slug: string;
  title: string;
  state: "live" | "paused" | "spent" | "expired";
  folder: string;
  lifetime: number;
  clicks: number;
  previous: number;
  spark?: number[];
  splits?: Revision[];
  breakdown?: { active: number; retired: number };
};
export type Report = {
  today: number;
  todayClicks: number;
  firstDay: number;
  daily: (number | null)[];
  scope: string;
  total: number;
  favorites: number;
  folders: Folder[];
  links: LinkData[];
};
export const shortURL = (l: LinkData) => (l.domain || location.host) + "/" + l.slug;
export const share = (n: number, total: number) => (total > 0 ? (100 * n) / total : null);
export const delta = (n: number, past: number | null) =>
  past === null ? null : past === 0 ? (n === 0 ? 0 : "fresh") : (100 * (n - past)) / past;
const sum = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0);
const day = 86400;
export const dateKey = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);
export function analyse(db: Report, period: Period, detail: boolean) {
  const end = period * 2,
    start = period,
    previous = 0,
    origin = db.today - end * day;
  const first = Math.min(end, Math.max(0, (db.firstDay - origin) / day));
  const from = Math.max(start, first);
  const measured = from < end,
    comparable = first === 0;
  const current = detail ? db.links[0] : undefined;
  const timeline = Array.from({ length: period }, (_, i) => ({
    day: start + i,
    previousDay: i,
    count: db.daily[start + i],
    past: db.daily[i],
  }));
  const rows = db.links
    .map((link) => ({
      link,
      clicks: link.clicks,
      displayCount: measured ? link.clicks : link.lifetime,
      prev: comparable ? link.previous : null,
    }))
    .sort(
      (a, b) => b.displayCount - a.displayCount || shortURL(a.link).localeCompare(shortURL(b.link)),
    );
  const total = sum(rows.map((r) => r.clicks));
  const past = comparable ? sum(rows.map((r) => r.prev!)) : null;
  const best = timeline.reduce((a, b) => ((a.count ?? -1) >= (b.count ?? -1) ? a : b), timeline[0]);
  const allTime = sum(rows.map((r) => r.link.lifetime));
  const earlierOnline = sum(db.daily.slice(first, start).map((n) => n ?? 0));
  const earlier = allTime - db.todayClicks - total - earlierOnline;
  const tests = rows.map((r) => r.link).filter((l) => l.splits?.some((s) => s.endedAt === null));
  const changes = Array.from(
    new Set(
      (current?.splits ?? [])
        .filter((s) => s.revision > 1)
        .map((s) => Math.floor((s.startedAt - origin) / day))
        .filter((i) => i >= from && i < end),
    ),
  );
  return {
    current,
    period,
    start,
    previous,
    first,
    from,
    end,
    origin,
    measured,
    comparable,
    timeline,
    rows,
    total,
    past,
    best: total ? best : null,
    tests,
    hasPrior: !!(
      current?.breakdown?.retired || current?.splits?.some((k) => k.endedAt !== null || k.revision > 1)
    ),
    changes,
    changeDay: changes.at(-1),
    withClicks: rows.filter((r) => r.clicks > 0).length,
    average: measured ? total / (end - from) : null,
    allTime,
    earlier,
    earlierOnline,
    today: db.todayClicks,
  };
}
export type Stats = ReturnType<typeof analyse>;
export type Row = Stats["rows"][number];

// Revisions are immutable allocations. Historical variant counters may span
// multiple revisions and therefore belong only in the lifetime section.
export function breakdown(l: LinkData, s: Stats) {
  return (l.splits || [])
    .map((rev) => {
      const from = Math.min(s.end, Math.max(s.from, Math.floor((rev.startedAt - s.origin) / day)));
      // An old revision may have received a click in the same second as an
      // edit. Keep that UTC bucket even for an edit at midnight.
      const total = sum(rev.variants.map((v) => v.clicks));
      const last = rev.endedAt === null ? s.end : Math.ceil((rev.endedAt - s.origin) / day);
      const until = Math.min(s.end, Math.max(last, from + (total ? 1 : 0)));
      const positive = sum(rev.variants.map((v) => Math.max(0, v.weight)));
      const rows = rev.variants.map((v) => ({
        ...v,
        weight: positive ? (100 * Math.max(0, v.weight)) / positive : 100 / rev.variants.length,
      }));
      return { revision: rev.revision, from, until, current: rev.endedAt === null, rows, total };
    })
    .filter((r) => r.current || r.until > r.from || r.total > 0);
}
export type Split = ReturnType<typeof breakdown>[number];
export function lifetime(l: LinkData) {
  const active = l.breakdown?.active ?? 0,
    archived = l.breakdown?.retired ?? 0;
  return { total: l.lifetime, active, archived, other: l.lifetime - active - archived };
}

const norm = (s: string) =>
  s.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ß", "ss");
export function rank(rows: Row[], query: string, sort: Sort, locale: string) {
  const raw = query
    .trim()
    .replace(/^https?:\/\//i, "")
    .split(/[?#]/, 1)[0]
    .replace(/\/$/, "");
  if (raw.includes("/")) {
    const host = raw.slice(0, raw.indexOf("/")).toLowerCase(),
      slug = raw.slice(raw.indexOf("/") + 1);
    const exact = rows.filter(
      (r) => (r.link.domain || location.host).toLowerCase() === host && r.link.slug === slug,
    );
    if (exact.length || rows.some((r) => (r.link.domain || location.host).toLowerCase() === host))
      return exact;
  }
  const text = norm(query);
  const result = rows.filter(
    ({ link: l }) => !text || norm(l.title + " " + shortURL(l)).includes(text),
  );
  if (sort !== "popular") {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    result.sort(
      (a, b) =>
        (sort === "infrequent" ? a.displayCount - b.displayCount : 0) ||
        collator.compare(a.link.title, b.link.title),
    );
  }
  return result;
}

export function csv(rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    if (v === null) return "";
    if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
    // Quote spreadsheet formulas, even after whitespace or format controls.
    const safe = /^[\s\p{Cc}\p{Cf}]*[+=@\-＝＋＠－]/u.test(v) || /^[\t\r\n]/.test(v) ? "'" + v : v;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
