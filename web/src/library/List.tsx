import { toggle, selected } from "./selection";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  FolderInput,
  FolderOpen,
  Link2,
  LockKeyhole,
  Pause,
  Pencil,
  Play,
  QrCode,
  SearchX,
  Star,
} from "lucide-react";
import { CopyButton, Floating, FolderName, Status, Tick, Expiry } from "./components";
import { Logo } from "./marks";
import { PageToggle } from "./Library";
import { interpolate } from "./i18n";
import { useLibrary, useI18n, short, protocol, isClosed, type Link, type Order } from "./model";

function RowActions({ item }: { item: Link }) {
  const { t } = useI18n(),
    { open, commit } = useLibrary();
  const active = item.status === "active";
  const more = t.more + " · " + item.title;
  return (
    <Floating label={more} className="icon-btn row-more" trigger={<Ellipsis size={20} />}>
      <button onClick={() => open({ kind: "form", item })}>
        <Pencil />
        {t.edit}
      </button>
      <button onClick={() => open({ kind: "qr", item })}>
        <QrCode />
        {t.qr}
      </button>
      <div className="divider" />
      <button onClick={() => commit({ action: "favorite", ids: [item.id] })}>
        <Star className={item.favorite ? "starred" : ""} />
        {item.favorite ? t.unfavorite : t.favorite}
      </button>
      <button onClick={() => open({ kind: "move", item })}>
        <FolderInput />
        {t.moveTo}
      </button>
      {!isClosed(item) && (
        <button onClick={() => commit({ action: active ? "pause" : "resume", ids: [item.id] })}>
          {active ? <Pause /> : <Play />}
          {active ? t.pauseOne : t.resumeOne}
        </button>
      )}
    </Floating>
  );
}
function Row({ item }: { item: Link }) {
  const { t, n, lang } = useI18n(),
    { v, q, sel, setSel, open } = useLibrary();
  const checked = selected(sel, item.id);
  const tick = () => setSel(toggle(sel, [item], !checked));
  const details = () => open({ kind: "details", item });
  return (
    <tr
      data-id={item.id}
      className={checked ? "selected" : ""}
      onClick={(e) => {
        if ((e.target as Element).closest("button,label,a") || window.getSelection()?.toString())
          return;
        e.currentTarget
          .querySelector<HTMLButtonElement>(".row-title")
          ?.focus({ preventScroll: true });
        details();
      }}
    >
      <td className="check-cell">
        <Tick label={t.select + " · " + item.title} checked={checked} change={tick} />
      </td>
      <td className="link-cell">
        <div className="identity">
          <Logo name={item.logo} dest={item.dest} />
          <div className="link-meta">
            <div className="link-title">
              <button
                className="row-title elide"
                type="button"
                title={item.title}
                onClick={(e) => {
                  e.currentTarget.focus({ preventScroll: true });
                  details();
                }}
              >
                {item.title}
              </button>
              {item.pin && (
                <span className="mini-pin" title={t.pin}>
                  <LockKeyhole size={12} />
                  <span className="sr">{t.pin}</span>
                </span>
              )}
              {item.favorite && (
                <span className="starred" title={t.fav}>
                  <Star size={12} />
                  <span className="sr">{t.fav}</span>
                </span>
              )}
            </div>
            <div className="short-url">
              <span className="elide" title={short(item)}>
                {short(item)}
              </span>
              <CopyButton value={protocol(item)} />
            </div>
          </div>
        </div>
      </td>
      <td className="folder-cell">
        <FolderName id={item.folder} v={v} />
      </td>
      <td className="click-cell">
        <a
          href={"/?" + new URLSearchParams({ lang, analytics: "1", scope: q.scope, link: item.id })}
          className="click-report"
          title={t.analytics}
          aria-label={
            t.analytics + " · " + item.title + " · " + n(item.clicks) + " " + t.clicks.toLowerCase()
          }
        >
          {n(item.clicks)}
        </a>
        {item.max > 0 && <span className="click-limit"> / {n(item.max)}</span>}
        <span className="mobile-clicks"> {t.clicks.toLowerCase()}</span>
      </td>
      <td className="state-cell">
        <Status state={item.status} />
      </td>
      <td className="date-cell">
        <Expiry row={item} />
      </td>
      <td className="row-actions">
        <RowActions item={item} />
      </td>
    </tr>
  );
}
function ColumnSort({
  type,
  reverse,
  label,
  className,
}: {
  type: Order;
  reverse?: Order;
  label: string;
  className: string;
}) {
  const { q, update } = useLibrary();
  const ordered = type === q.sort || reverse === q.sort;
  const asc = q.sort === "least" || q.sort === "az" || q.sort === "expiry";
  const Icon = !ordered ? ArrowUpDown : asc ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      className={className}
      aria-sort={ordered ? (asc ? "ascending" : "descending") : "none"}
    >
      <button
        className="col-sort"
        onClick={() => update({ sort: q.sort === type ? reverse || "recent" : type })}
      >
        {label}
        <Icon size={12} />
      </button>
    </th>
  );
}
function Pages() {
  const { v, update } = useLibrary(),
    { t, n } = useI18n();
  const pages = Math.ceil(v.found / v.size);
  const start = (v.page - 1) * v.size;
  const jump = (page: number) => update({ page }, true);
  return (
    <nav className="pages" aria-label={t.page}>
      <div className="showing">
        <span>
          {n(start + 1)}–{n(Math.min(start + v.size, v.found))} {t.of} {n(v.found)}
        </span>
        <label>
          {t.perPage}
          <select
            value={v.size}
            aria-label={t.perPage}
            onChange={(e) => update({ size: +e.target.value }, true)}
          >
            {[25, 50, 100].map((size) => (
              <option key={size}>{size}</option>
            ))}
          </select>
        </label>
      </div>
      {pages > 1 && (
        <div className="page-steps">
          <button
            className="icon-btn"
            aria-label={t.first}
            title={t.first}
            disabled={v.page === 1}
            onClick={() => jump(1)}
          >
            <ChevronFirst />
          </button>
          <button
            className="icon-btn"
            aria-label={t.prev}
            title={t.prev}
            disabled={v.page === 1}
            onClick={() => jump(v.page - 1)}
          >
            <ChevronLeft />
          </button>
          <span>{interpolate(t.pageOf, { p: n(v.page), n: n(pages) })}</span>
          <button
            className="icon-btn"
            aria-label={t.next}
            title={t.next}
            disabled={v.page === pages}
            onClick={() => jump(v.page + 1)}
          >
            <ChevronRight />
          </button>
          <button
            className="icon-btn"
            aria-label={t.final}
            title={t.final}
            disabled={v.page === pages}
            onClick={() => jump(pages)}
          >
            <ChevronLast />
          </button>
        </div>
      )}
    </nav>
  );
}
function Empty() {
  const { q, open, update, setScope } = useLibrary(),
    { t } = useI18n();
  const filters = q.q || q.state || q.extra;
  const fav = q.scope === "fav",
    all = q.scope === "all";
  const I = filters ? SearchX : fav ? Star : all ? Link2 : FolderOpen;
  return (
    <div className="empty surface">
      <I size={32} />
      <h2>{filters ? t.empty : fav ? t.emptyFav : all ? t.emptyAll : t.emptyFolder}</h2>
      <p>{filters ? t.emptyHelp : fav ? t.emptyFavBody : all ? t.start : t.emptyHelpFolder}</p>
      <button
        className="button secondary"
        onClick={() =>
          filters
            ? update({ q: "", state: "", extra: "" })
            : fav
              ? setScope("all")
              : open({ kind: "form" })
        }
      >
        {filters ? t.clear : fav ? t.all : t.new}
      </button>
    </div>
  );
}
export function List() {
  const { v, busy } = useLibrary(),
    { t } = useI18n();
  if (!v.found) return <Empty />;
  return (
    <div className="table-wrap surface" aria-busy={busy}>
      <table aria-label={t.links} role="table">
        <thead>
          <tr>
            <th scope="col" className="check-cell">
              <PageToggle />
            </th>
            <ColumnSort type="az" label={t.link} className="link-cell" />
            <th scope="col" className="folder-cell">
              {t.folder}
            </th>
            <ColumnSort type="most" reverse="least" label={t.clicks} className="click-cell" />
            <th scope="col" className="state-cell">
              {t.status}
            </th>
            <ColumnSort type="expiry" label={t.expiration} className="date-cell" />
            <th scope="col" className="row-actions">
              <span className="sr">{t.more}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {v.items.map((r) => (
            <Row key={r.id} item={r} />
          ))}
        </tbody>
      </table>
      <Pages />
    </div>
  );
}
