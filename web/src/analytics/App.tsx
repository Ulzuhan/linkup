import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ChevronDown,
  Download,
  ShieldCheck,
  LoaderCircle,
  RefreshCw,
  History,
  Clock,
  ChartNoAxesCombined,
} from "lucide-react";
import { useShell } from "../shell";
import { AnalyticsContext, useAnalytics, useReport, useDashboard } from "./model";
import { periods, shortURL, type Report } from "./analytics";
import { words } from "./i18n";
import { Sidebar, ScopeMark, Overlay } from "./Panels";
import { Ranking, Ledger } from "./Ranking";
import { Experiment } from "./Experiment";
import { Chart } from "./Chart";
import { Logo } from "./Visuals";

function Toolbar() {
  const {
    t,
    route,
    stats: s,
    dialog,
    back,
    update,
    ranked,
    folder,
    libraryURL,
    switching,
  } = useAnalytics();
  const l = s.current;
  return (
    <div className="toolbar">
      <div className="page-name">
        {l || route.list ? (
          <button aria-label={t.back} title={t.back} className="icon-btn back" onClick={back}>
            <ArrowLeft size={18} />
          </button>
        ) : (
          <a href={libraryURL} aria-label={t.myLinks} title={t.myLinks} className="icon-btn back">
            <ArrowLeft size={18} />
          </a>
        )}
        {l && <Logo link={l} />}
        <div>
          <h1 title={l?.title}>{l?.title ?? (route.list ? t.rank : t.title)}</h1>
          {l && (
            <div className="sub-name">
              <span title={shortURL(l)}>{shortURL(l)}</span>
              <b className={"stat-state " + l.state}>{t[l.state]}</b>
            </div>
          )}
        </div>
      </div>
      {!l && (
        <button className="scope-btn" title={t.scope} onClick={() => dialog("scope")}>
          <ScopeMark scope={route.scope} />
          <span>{folder(route.scope)}</span>
          <ChevronDown size={14} />
        </button>
      )}
      <div className="period" role="group" aria-label={t.period}>
        {periods.map((p) => (
          <button
            key={p}
            data-days={p}
            aria-pressed={route.period === p}
            onClick={() => update({ period: p, page: 0 })}
          >
            {p}
            <span> {t.days}</span>
          </button>
        ))}
      </div>
      <button
        className="export"
        title={t.download}
        aria-label={t.download}
        disabled={switching || !s.rows.length || (route.list && !ranked.length)}
        onClick={() => dialog("export")}
      >
        <Download size={16} />
        <span>{t.download}</span>
      </button>
    </div>
  );
}

function Surface() {
  const {
    t,
    route,
    stats: s,
    modal,
    dialog,
    libraryURL,
    n,
    openList,
    error,
    switching,
    reload,
  } = useAnalytics();
  return (
    <div className="app-stage">
      <div className="shell">
        <Sidebar />
        <div
          className="analytics-body"
          id="analytics-body"
          tabIndex={-1}
          data-view={route.list ? "list" : s.current ? "link" : "dashboard"}
        >
          <Toolbar />
          {error > 0 && (
            <div className="refresh-warning" role="status">
              <span>{t.stale}</span>
              <button className="text-link" onClick={reload}>
                <RefreshCw size={15} /> {t.retry}
              </button>
            </div>
          )}
          {switching && (
            <span role="status" className="sr">
              {t.loading}
            </span>
          )}
          <div className="report-content" aria-busy={switching} inert={switching}>
            {route.list ? (
              <Ranking full />
            ) : !s.rows.length ? (
              <section className="stat-card stat-empty no-links">
                <ChartNoAxesCombined size={32} />
                <h2>{t.noLinks}</h2>
                <a className="text-link" href={libraryURL}>
                  {t.myLinks}
                </a>
              </section>
            ) : (
              <>
                <Chart />
                {s.current ? (
                  <div
                    className={
                      "insights single" +
                      (s.hasPrior && s.current.splits?.some((k) => k.endedAt === null)
                        ? " with-past"
                        : "")
                    }
                  >
                    <Experiment />
                    <Ledger />
                  </div>
                ) : (
                  <div className="insights">
                    <Ranking />
                    <Experiment />
                  </div>
                )}
              </>
            )}
            <footer className="under">
              <button onClick={() => dialog("info")}>
                <ShieldCheck size={14} />
                {t.privacy} · UTC
              </button>
              {!route.list && s.measured && (
                <span title={t.lifetime}>
                  <History size={14} />
                  {t.lifetime} · {n(s.allTime)}
                </span>
              )}
              {!route.list && s.measured && (
                <span>
                  <Clock size={14} />
                  {t.liveToday} · {n(s.today)}
                </span>
              )}
              {route.list && (
                <a className="text-link" href={libraryURL}>
                  {t.myLinks}
                </a>
              )}
              {s.current && (
                <button className="text-link" onClick={openList}>
                  {t.rank}
                </button>
              )}
            </footer>
          </div>
        </div>
      </div>
      {modal && <Overlay key={modal} />}
    </div>
  );
}

function Dashboard({ state, db }: { state: ReturnType<typeof useReport>; db: Report }) {
  const model = useDashboard(state, db);
  return (
    <AnalyticsContext.Provider value={model}>
      <Surface />
    </AnalyticsContext.Provider>
  );
}

function App() {
  const { lang } = useShell();
  const state = useReport(lang);
  const { db, error, reload } = state;
  const t = words(lang);
  return (
    <div className="analytics">
      {db ? (
        <Dashboard state={state} db={db} />
      ) : (
        <div className="loading" role={error ? "alert" : "status"} id="analytics-body" tabIndex={-1}>
          {error ? (
            <>
              <p>
                {error === 404 || error === 400
                  ? t.missing
                  : error === 401 || error === 403
                    ? t.session
                    : error === 429
                      ? t.busy
                      : t.error}
              </p>
              {error !== 401 && error !== 403 && error !== 404 && error !== 400 && (
                <button className="export" onClick={reload}>
                  <RefreshCw size={16} />
                  {t.retry}
                </button>
              )}
              <a className="text-link" href={"/?lang=" + lang}>
                {t.myLinks}
              </a>
            </>
          ) : (
            <>
              <LoaderCircle aria-hidden className="spinner" size={32} />
              <span className="sr">{t.loading}</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("main")!).render(<App />);
