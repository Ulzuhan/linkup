import type { Batch, Selection } from "./selection";
import { api, type Link as SavedLink } from "../model";
import { cfg, shortURL } from "../ui";
import { createContext, useContext } from "react";
import { words, number, interpolate, formatDate, type Lang, type Label } from "./i18n";

export const states = ["active", "paused", "expired", "spent"] as const;
export type State = (typeof states)[number];
export const colors = ["purple", "blue", "orange", "rose", "teal", "lime", "indigo"] as const;
export type Color = (typeof colors)[number];
export const sorts = ["recent", "old", "most", "least", "last", "az", "expiry"] as const;
export type Order = (typeof sorts)[number];
export const extraFilters = ["pin", "zero", "soon", "cap", "never"] as const;
export type Extra = (typeof extraFilters)[number];
export type Folder = { id: string; name: string; color: Color; count: number };
export type Link = {
  id: string;
  title: string;
  dest: string;
  slug: string;
  folder: string;
  tags: string[];
  pin: boolean;
  logo: string;
  favorite: boolean;
  max: number;
  clicks: number;
  created: number;
  last: number;
  expires: string;
  raw: SavedLink;
  resumable: boolean;
  status: State;
};
export type Query = {
  q: string;
  scope: string;
  state: State | "";
  extra: Extra | "";
  sort: Order;
  size: number;
  page: number;
};
export type Counts = Record<State, number>;
export type View = {
  revision: string;
  resumable: number;
  today: string;
  total: number;
  favorites: number;
  folders: Folder[];
  items: Link[];
  counts: Counts;
  matching: Counts;
  clicks: number;
  chart: { slug: string; domain: string; clicks: number }[];
  found: number;
  page: number;
  size: number;
  scope: string;
};
export type Panel =
  | { kind: "library" | "filters" | "sort" | "chart" | "import" }
  | { kind: "details" | "qr" | "delete"; item: Link }
  | { kind: "form"; item?: Link; simulate?: boolean }
  | { kind: "folder" | "removeFolder"; folder?: Folder }
  | { kind: "manual"; value: string }
  | { kind: "move" | "pause" | "resume"; item?: Link };
export type Command = {
  action:
    | "pause"
    | "resume"
    | "move"
    | "delete"
    | "undo"
    | "favorite"
    | "folder"
    | "rename"
    | "removeFolder"
    | "edit"
    | "create";
  ids?: string[];
  except?: string[];
  all?: boolean;
  folder?: string;
  color?: Color;
  name?: string;
  values?: Record<string, unknown>;
  undo?: string;
};
export const defaults: Query = {
  q: "",
  scope: "all",
  state: "",
  extra: "",
  sort: "recent",
  page: 1,
  size: 25,
};
export function readQuery(): Query {
  const p = new URLSearchParams(location.search);
  const scope = p.get("scope") || p.get("folder") || "all";
  const check = <T extends string>(key: string, choices: readonly T[], fallback: T): T => {
    const value = p.get(key) as T;
    return choices.includes(value) ? value : fallback;
  };
  return {
    q: (p.get("q") || (p.get("tag") ? "#" + p.get("tag") : "")).slice(0, 160),
    scope: /^[A-Za-z0-9_-]{1,128}$/.test(scope) ? scope : "all",
    page: Math.max(1, parseInt(p.get("page") || "1") || 1),
    size: Number(check("size", ["25", "50", "100"], "25")),
    state: check("state", states, ""),
    extra: check("extra", extraFilters, ""),
    sort: check("sort", sorts, "recent"),
  };
}
export function params(q: Query, lang: Lang) {
  const data = new URLSearchParams({ lang });
  for (const key of Object.keys(defaults) as (keyof Query)[])
    if (q[key] !== defaults[key]) data.set(key, "" + q[key]);
  return data;
}

export const palette = {
  purple: "#a78bfa",
  blue: "#60a5fa",
  orange: "#fb923c",
  rose: "#fb7185",
  teal: "#2dd4bf",
  lime: "#a3e635",
  indigo: "#818cf8",
} as const;
export function colorOf(value: string): Color {
  const hex = value.toLowerCase();
  if (!/^#[\da-f]{6}$/.test(hex)) return "teal";
  const distance = (name: Color) =>
    [1, 3, 5].reduce(
      (d, i) =>
        d +
        Math.pow(
          parseInt(hex.slice(i, i + 2), 16) - parseInt(palette[name].slice(i, i + 2), 16),
          2,
        ),
      0,
    );
  return colors.reduce((a, b) => (distance(a) < distance(b) ? a : b));
}
type Entry = SavedLink & { favorite: boolean; status: State; resumable: boolean };
type LibraryPage = Omit<View, "items" | "today" | "folders"> & {
  items: Entry[];
  folders: (Omit<Folder, "color"> & { color: string })[];
};
export function localDay(stamp: number) {
  const d = new Date(stamp);
  return Number.isNaN(+d)
    ? ""
    : new Date(stamp - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
// Icons are bundled locally. Never query a favicon server with a private URL.
const icons: Record<string, string> = {
  "figma.com": "figma",
  "drive.google.com": "drive",
  "docs.google.com": "drive",
  "forms.gle": "forms",
  "calendar.google.com": "calendar",
  "notion.so": "notion",
  "notion.site": "notion",
  "youtube.com": "youtube",
  "youtu.be": "youtube",
  "spotify.com": "spotify",
  "open.spotify.com": "spotify",
  "framer.com": "framer",
  "github.com": "github",
  "linear.app": "linear",
  "dropbox.com": "dropbox",
};
function iconFor(dest: string) {
  try {
    const h = new URL(dest).hostname.replace(/^www\./, "");
    return Object.hasOwn(icons, h) ? icons[h] : "web";
  } catch {
    return "web";
  }
}
export function mapItem(row: Entry): Link {
  return {
    raw: row,
    id: row.id,
    slug: row.slug,
    title: row.title || row.slug,
    dest: row.target_url,
    folder: row.folder_id || "",
    tags: row.tags || [],
    pin: row.has_pin,
    logo: iconFor(row.target_url),
    favorite: row.favorite,
    max: Math.max(0, row.max_clicks || 0),
    clicks: row.click_count,
    created: row.created_at * 1000,
    last: (row.last_clicked_at || 0) * 1000,
    expires: row.expires_at && row.expires_at > 0 ? localDay(row.expires_at * 1000) : "",
    status: row.status,
    resumable: row.resumable,
  };
}
export async function request(q: Query, lang: Lang, signal?: AbortSignal): Promise<View> {
  const page = await api<LibraryPage>("library?" + params(q, lang), "GET", undefined, signal);
  return {
    ...page,
    today: localDay(Date.now()),
    items: page.items.map(mapItem),
    folders: page.folders.map((f, i) => ({ ...f, id: i ? f.id : "", color: colorOf(f.color) })),
  };
}
export type Result = { changed: number; undo?: string; newId?: string; created?: SavedLink };
export async function write(q: Query, lang: Lang, cmd: Command, view: View): Promise<Result> {
  const { action, ids, folder, color, name, values } = cmd;
  const one = { changed: 1 };
  switch (action) {
    case "folder":
    case "rename": {
      const creating = action === "folder";
      const prior = view.folders.find((f) => f.id === folder);
      const change = {
        name: name?.trim() || "",
        color: color && color !== prior?.color ? palette[color] : undefined,
      };
      if (!change.name) throw Error("invalid");
      if (
        view.folders.some(
          (f) => f.id !== folder && f.name.trim().toLowerCase() === change.name.toLowerCase(),
        )
      )
        throw Error("duplicateFolder");
      const data = await api<{ id: string }>(
        creating ? "folders" : "folders/" + encodeURIComponent(folder!),
        creating ? "POST" : "PATCH",
        change,
      );
      return { ...one, newId: data.id };
    }
    case "removeFolder":
      await api("folders/" + encodeURIComponent(folder!), "DELETE");
      return one;
    case "delete":
      await api("links/" + encodeURIComponent(ids![0]), "DELETE");
      return one;
    case "create": {
      const { link } = await api<{ link: SavedLink }>("links", "POST", values);
      return { ...one, newId: link.id, created: link };
    }
    case "edit":
      await api("links/" + encodeURIComponent(ids![0]), "PATCH", values);
      return one;
    default:
      return api<Result>("library/batch?" + params(q, lang), "POST", {
        ...cmd,
        revision: view.revision,
      });
  }
}
export type Preferences = { lang: Lang };
export function locale(p: Preferences) {
  const t = words(p.lang);
  const n = (value: number) => number(value, p.lang);
  const date = (v: number | string, clock = false) => formatDate(v, p.lang, clock);
  const phrase = (key: Label, count: number) => interpolate(t[key], { n: n(count) });
  return { ...p, t, n, date, phrase };
}
export const I18nContext = createContext<ReturnType<typeof locale> | null>(null);
export const useI18n = () => useContext(I18nContext)!;
export type Model = {
  v: View;
  q: Query;
  update: (patch: Partial<Query>, scroll?: boolean) => void;
  setScope: (scope: string) => void;
  open: (p: Panel, replace?: boolean) => void;
  close: () => void;
  back: () => void;
  busy: boolean;
  mutating: boolean;
  error: Label | "";
  clearError: () => void;
  commit: (cmd: Command) => Promise<void>;
  copy: (value: string, dest?: boolean) => void;
  sel: Selection;
  setSel: (sel: Selection) => void;
  batch: Batch;
};
export const ModelContext = createContext<Model | null>(null);
export const useLibrary = () => useContext(ModelContext)!;
export const hostFor = (domain: string) => domain || cfg.domain || location.host;
export const short = (item: Link) => hostFor(item.raw.domain) + "/" + item.slug;
export const protocol = (item: Link) => shortURL(item.raw);
export const dayDiff = (date: string, today: string) =>
  Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
export const linkedFolder = (v: View, id: string) =>
  v.folders.find((a) => a.id === id) || v.folders[0];
export const isClosed = (row: Link) => row.status !== "active" && !row.resumable;
