import {
  createContext,
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import {
  analyse,
  rank,
  periods,
  pageSize,
  dateKey,
  type LinkData,
  type Report,
  type Period,
  type Sort,
} from "./analytics";
import { words, type Lang } from "./i18n";
import { requestReport } from "./request";

type Route = {
  scope: string;
  period: Period;
  link: string;
  list: boolean;
  exp: string;
  compare: boolean;
  table: boolean;
  page: number;
  sort: Sort;
  q: string;
};
export type Modal = "info" | "scope" | "export" | "tests" | null;
type Position = { route: Route; y: number; anchor: string | null };
const defaults: Route = {
  scope: "all",
  period: 30,
  link: "",
  list: false,
  exp: "",
  compare: true,
  table: false,
  page: 0,
  sort: "popular",
  q: "",
};
function read(): Route {
  const p = new URLSearchParams(location.search);
  const link = p.get("link") || "";
  return {
    ...defaults,
    scope: p.get("scope") || "all",
    period: periods.find((k) => String(k) === p.get("days")) || 30,
    link,
    list: !link && p.get("ranking") === "1",
    exp: p.get("test") || "",
    compare: p.get("compare") !== "off",
    table: p.get("chart") === "table",
  };
}
function address(r: Route, lang: Lang) {
  const p = new URLSearchParams({ analytics: "1", lang });
  if (r.period !== 30) p.set("days", String(r.period));
  if (r.scope !== "all") p.set("scope", r.scope);
  if (r.link) p.set("link", r.link);
  if (r.exp && !r.link) p.set("test", r.exp);
  if (!r.compare) p.set("compare", "off");
  if (r.table && !r.list) p.set("chart", "table");
  if (r.list) p.set("ranking", "1");
  return "/?" + p;
}
export function useReport(lang: Lang) {
  const [route, setRoute] = useState(read);
  const [modal, dialog] = useState<Modal>(null);
  const [retry, refresh] = useState(0);
  const [loaded, finish] = useState<{ key: string; link: string; db: Report } | null>(null);
  const [error, fail] = useState(0);
  const { period, scope, link } = route;
  const key = String(new URLSearchParams({ days: String(period), scope, ...(link ? { link } : {}) }));
  // Keep the period controls mounted for keyboard focus and rapid switches.
  // Data from another link or folder must never be shown while navigating.
  const db = loaded?.link === link && loaded.db.scope === scope ? loaded.db : null;
  const switching = !!db && loaded?.key !== key;
  const [positions] = useState(() => new Map<number, Position>());
  const restore = useRef<Position | null>(null);
  const pendingFocus = useRef(false);
  const [session] = useState(() => Math.random().toString(36).slice(2));
  const index = useRef(0);
  function reload() {
    fail(0);
    refresh((x) => x + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let stopped = false;
    fail(0);
    requestReport(key, controller.signal)
      .then(async (res) => {
        if (!res.ok) throw res.status;
        const data: Report = await res.json();
        if (
          data.daily.length !== 2 * period ||
          !Array.isArray(data.links) ||
          data.scope !== scope ||
          (link && data.links[0]?.id !== link)
        )
          throw Error();
        if (!stopped) finish({ key, link, db: data });
      })
      .catch((e) => {
        if (!stopped) {
          const status = typeof e === "number" ? e : 500;
          // A transient refresh failure may keep the exact same report in
          // memory. Clear it immediately on session or permission changes.
          finish((old) => (old?.key === key && (status === 429 || status >= 500) ? old : null));
          fail(status);
          dialog(null);
        }
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      stopped = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [key, link, scope, period, retry]);
  useEffect(() => {
    function visible() {
      if (document.visibilityState === "visible" && !document.querySelector("dialog[open]")) reload();
    }
    function shown(e: PageTransitionEvent) {
      if (e.persisted) visible();
    }
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", shown);
    const timer = setInterval(visible, 60000);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", shown);
      clearInterval(timer);
    };
  }, []);
  function update(next: Partial<Route>, push = false) {
    const value = { ...route, ...next };
    if (push) {
      // Keep pasted searches and scroll positions in this tab's memory only.
      positions.set(index.current, {
        route,
        y: window.scrollY,
        anchor: document.activeElement?.getAttribute("data-focus") ?? null,
      });
      index.current++;
      positions.delete(index.current);
      restore.current = null;
      pendingFocus.current = true;
      history.pushState({ analytics: session, index: index.current }, "", address(value, lang));
    }
    if (
      key !==
      new URLSearchParams({
        days: String(value.period),
        scope: value.scope,
        ...(value.link ? { link: value.link } : {}),
      }).toString()
    )
      fail(0);
    setRoute(value);
  }
  useLayoutEffect(() => {
    history.replaceState({ analytics: session, index: index.current }, "", address(route, lang));
  }, [route, session, lang]);
  useEffect(() => {
    const before = history.scrollRestoration;
    history.scrollRestoration = "manual";
    function pop(e: PopStateEvent) {
      dialog(null);
      if (e.state?.analytics !== session) {
        index.current = 0;
        setRoute(read());
        return;
      }
      index.current = e.state.index;
      restore.current = positions.get(index.current) ?? null;
      pendingFocus.current = true;
      fail(0);
      setRoute(restore.current?.route ?? read());
    }
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("popstate", pop);
      history.scrollRestoration = before;
    };
  }, [session, positions]);
  useLayoutEffect(() => {
    if ((!db && !error) || !pendingFocus.current) return;
    pendingFocus.current = false;
    const prior = restore.current;
    restore.current = null;
    const focus = prior?.anchor
      ? document.querySelector<HTMLElement>('[data-focus="' + CSS.escape(prior.anchor) + '"]')
      : null;
    (focus || document.getElementById("analytics-body"))?.focus({ preventScroll: true });
    window.scrollTo({ top: prior?.y || 0, behavior: "instant" });
  }, [db, route, error]);
  function back() {
    if (index.current > 0) history.back();
    else update({ ...defaults, period, scope, compare: route.compare }, true);
  }
  function setScope(scope: string) {
    update({ scope, list: route.list && !link, link: "", exp: "", q: "", page: 0 }, true);
  }
  function openLink(l: LinkData) {
    update({ link: l.id, list: false, table: false }, true);
  }
  function openList() {
    update({ link: "", list: true, table: false, page: 0, sort: "popular", q: "" }, true);
  }
  return {
    db,
    error,
    switching,
    reload,
    route,
    modal,
    dialog,
    lang,
    back,
    setScope,
    openList,
    openLink,
    update,
  };
}

function format(lang: Lang, origin: number) {
  const locale = { en: "en-GB", es: "es-ES", de: "de-DE", fr: "fr-FR" }[lang];
  const whole = new Intl.NumberFormat(locale, { useGrouping: "always", maximumFractionDigits: 0 });
  const frac = new Intl.NumberFormat(locale, { useGrouping: "always", maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const options = { timeZone: "UTC", day: "numeric", month: "short" } as const;
  const dt = new Intl.DateTimeFormat(locale, options),
    full = new Intl.DateTimeFormat(locale, { ...options, year: "numeric", weekday: "short" });
  const stamp = (i: number) => origin + i * 86400;
  const date = (i: number, long = false) =>
    (long ? full : dt).format(stamp(i) * 1000).replace(/\.$/, "");
  return {
    n: (v: number) => whole.format(v),
    decimal: (v: number) => frac.format(v),
    pct: (v: number | null) => (v === null ? "—" : percent.format(v / 100)),
    date,
    iso: (i: number) => dateKey(stamp(i)),
    range: (a: number, b: number) => (a < b ? date(a) + (b - a > 1 ? " – " + date(b - 1) : "") : "—"),
  };
}

export function useDashboard(state: ReturnType<typeof useReport>, db: Report) {
  const { route, lang } = state;
  const t = useMemo(() => words(lang), [lang]);
  const { scope, link, q, sort } = route;
  const period = (db.daily.length / 2) as Period;
  const stats = useMemo(() => analyse(db, period, !!link), [db, period, link]);
  const ranked = useMemo(() => rank(stats.rows, q, sort, lang), [stats, q, sort, lang]);
  const page = Math.min(route.page, Math.max(0, Math.ceil(ranked.length / pageSize) - 1));
  const fmt = useMemo(() => format(lang, stats.origin), [lang, stats.origin]);
  const experiment = stats.tests.find((l) => l.id === route.exp) || stats.tests.at(0);
  const groups = useMemo(
    () =>
      new Map(
        [
          { id: "all", name: t.all, count: db.total, color: "" },
          { id: "fav", name: t.fav, count: db.favorites, color: "" },
          ...db.folders.map((f) => (f.id === "0" ? { ...f, name: t.none } : f)),
        ].map((f) => [f.id, f] as const),
      ),
    [db, t],
  );
  const folder = (key: string) => groups.get(key)?.name || t.none;
  const libraryURL = "/?" + new URLSearchParams({ lang, ...(scope === "all" ? {} : { scope }) });
  useLayoutEffect(() => {
    document.title = (stats.current?.title ?? (route.list ? t.rank : t.title)) + " · LinkUp";
  }, [stats.current, route.list, t]);
  return { ...state, ...fmt, db, stats, ranked, page, experiment, t, groups, folder, libraryURL };
}
export const AnalyticsContext = createContext<ReturnType<typeof useDashboard> | null>(null);
export function useAnalytics() {
  return useContext(AnalyticsContext)!;
}
