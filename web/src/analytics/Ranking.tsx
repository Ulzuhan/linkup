import {
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  Search,
  X,
  ChevronDown,
  ArrowDownWideNarrow,
  Link2,
  MousePointerClick,
  History,
} from "lucide-react";
import { useAnalytics } from "./model";
import { shortURL, pageSize, share, type Row, type Sort } from "./analytics";
import { Change, Spark, Logo } from "./Visuals";
function Item({ row: r, full }: { row: Row; full: boolean }) {
  const { openLink, n, route, stats, t, pct, folder } = useAnalytics();
  const l = r.link;
  const compare = route.compare && stats.comparable;
  return (
    <button
      className="rank-item"
      data-focus={"row-" + l.id}
      data-link={l.id}
      onClick={() => openLink(l)}
    >
      <span className="link-id">
        <Logo link={l} />
        <span className="row-name">
          <b>{l.title}</b>
          <small>{shortURL(l)}</small>
        </span>
      </span>
      {full && <span className="category">{folder(l.folder)}</span>}
      {full && <span className={"stat-state " + l.state}>{t[l.state]}</span>}
      <Spark link={l} />
      <strong>{n(r.displayCount)}</strong>
      {compare ? (
        <Change value={r.clicks} previous={r.prev} />
      ) : (
        <span className="share">
          {pct(share(r.displayCount, stats.measured ? stats.total : stats.allTime))}
        </span>
      )}
      <ChevronRight className="row-next" size={15} />
    </button>
  );
}
function SearchBar() {
  const { route, t, update } = useAnalytics();
  return (
    <div className="stat-filters">
      <label className="stat-search">
        <Search size={17} />
        <input
          type="search"
          aria-label={t.search}
          maxLength={100}
          value={route.q}
          placeholder={t.search}
          onChange={(e) => update({ q: e.target.value, page: 0 })}
        />
        {route.q && (
          <button
            aria-label={t.clear}
            onClick={(e) => {
              update({ q: "", page: 0 });
              e.currentTarget.parentElement?.querySelector("input")?.focus();
            }}
          >
            <X size={16} />
          </button>
        )}
      </label>
      <label className="sorter">
        <ArrowDownWideNarrow size={17} />
        {t[route.sort]}
        <ChevronDown size={15} />
        <select
          aria-label={t.sort}
          value={route.sort}
          onChange={(e) => update({ sort: e.target.value as Sort, page: 0 })}
        >
          {(["popular", "infrequent", "name"] as const).map((k) => (
            <option key={k} value={k}>
              {t[k]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
export function Ranking({ full = false }: { full?: boolean }) {
  const { route, t, openList, update, stats: s, ranked, page, n, range, libraryURL } = useAnalytics();
  const start = pageSize * page;
  const rows = full ? ranked.slice(start, start + pageSize) : s.rows.slice(0, 5);
  const compare = route.compare && s.comparable;
  const heading = s.measured ? t.top : t.lifetime;
  function moveTo(page: number) {
    update({ page });
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(".ranking .rank-item")?.focus({ preventScroll: true });
      document.querySelector(".ranking")?.scrollIntoView({ block: "start" });
    });
  }
  return (
    <>
      {full && (
        <>
          <SearchBar />
          <div className="list-caption">
            <span aria-live="polite">
              {n(ranked.length)} {ranked.length === 1 ? t.oneLink : t.manyLinks}
            </span>
            <span>{s.measured ? range(s.from, s.end) + " · UTC" : t.lifetime}</span>
          </div>
        </>
      )}
      <section
        className={"stat-card ranking" + (full ? " full" : "")}
        aria-label={full ? t.rank : heading}
      >
        {!full && (
          <header className="stat-card-title">
            <h2>
              <Link2 />
              {heading}
            </h2>
            <button data-focus="see-all" className="text-link" onClick={openList}>
              {t.viewAll}
              <ArrowRight size={15} />
            </button>
          </header>
        )}
        <div className="rank-grid">
          <div className="rank-head">
            <span>{t.link}</span>
            {full && (
              <>
                <span className="category">{t.folder}</span>
                <span className="status-col">{t.status}</span>
              </>
            )}
            <span className="trend">{t.trend}</span>
            <span>{t.clicks}</span>
            <span>{compare ? t.change : t.share}</span>
            <span className="row-next" />
          </div>
          {rows.map((r) => (
            <Item key={r.link.id} row={r} full={full} />
          ))}
        </div>
        {rows.length === 0 && (
          <div className="stat-empty">
            <Search size={24} />
            <p>{route.q ? t.noneFound : t.noLinks}</p>
            {route.q ? (
              <button className="text-link" onClick={() => update({ q: "", page: 0 })}>
                {t.clear}
              </button>
            ) : (
              <a className="text-link" href={libraryURL}>
                {t.myLinks}
              </a>
            )}
          </div>
        )}
        {full && !!ranked.length && (
          <footer className="pager">
            <span>
              {n(start + 1)}–{n(start + rows.length)} {t.from} {n(ranked.length)}
            </span>
            <button
              className="icon-btn"
              title={t.prev}
              aria-label={t.prev}
              onClick={() => moveTo(page - 1)}
              disabled={!page}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              className="icon-btn"
              title={t.next}
              aria-label={t.next}
              onClick={() => moveTo(page + 1)}
              disabled={start + rows.length >= ranked.length}
            >
              <ChevronRight size={18} />
            </button>
          </footer>
        )}
      </section>
    </>
  );
}
export function Ledger() {
  const { stats: s, t, n, range, db } = useAnalytics();
  const parts = [
    { value: s.earlier, name: t.baseline, color: "var(--prev)" },
    {
      value: s.earlierOnline,
      name: s.first < s.from ? range(s.first, s.from) : "",
      color: "var(--violet)",
    },
    { value: s.total, name: s.measured ? range(s.from, s.end) : "", color: "var(--accent)" },
    {
      value: s.today,
      name: db.firstDay > db.today ? t.partialToday : t.liveToday,
      color: "var(--amber)",
    },
  ].filter((p) => p.name);
  return (
    <section className="stat-card ledger" aria-label={t.overview}>
      <header className="stat-card-title">
        <h2>
          <History />
          {t.overview}
        </h2>
      </header>
      <div className="ledger-total">
        <div>
          <span>{t.lifetime}</span>
          <b>{n(s.allTime)}</b>
        </div>
        <MousePointerClick size={30} />
      </div>
      <div className="stack" aria-hidden>
        {parts.map((p) => (
          <i
            key={p.name}
            style={{
              flex: p.value,
              display: p.value ? undefined : "none",
              background: p.color,
            }}
          />
        ))}
      </div>
      <dl>
        {parts.map((p) => (
          <div key={p.name}>
            <dt>
              <i
                style={{
                  background: p.color,
                }}
              />
              {p.name}
            </dt>
            <dd>{n(p.value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
