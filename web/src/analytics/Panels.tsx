import { useEffect, useRef } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  CircleHelp,
  Download,
  FileSpreadsheet,
  Folder,
  FolderOpen,
  Link2,
  MousePointerClick,
  ShieldCheck,
  Split,
  Star,
  X,
} from "lucide-react";
import { LinkArt } from "./LinkArt";
import { Logo } from "./Visuals";
import { useAnalytics } from "./model";
import { breakdown, csv, share, shortURL, type Scope } from "./analytics";

export function ScopeMark({ scope }: { scope: Scope }) {
  const Icon = scope === "all" ? Link2 : scope === "fav" ? Star : scope === "0" ? FolderOpen : Folder;
  const { groups } = useAnalytics();
  const raw = groups.get(scope)?.color || "";
  const color = /^#[0-9a-f]{6}$/i.test(raw) ? raw : undefined;
  return (
    <Icon
      size={17}
      className="folder"
      style={color ? { color: "color-mix(in srgb, " + color + " 82%, var(--text))" } : undefined}
    />
  );
}
function Folders() {
  const { t, groups, folder, db, route, setScope, dialog, n, libraryURL } = useAnalytics();
  function entry(k: Scope) {
    return (
      <button
        className="nav-item"
        key={k}
        data-scope={k}
        onClick={() => {
          dialog(null);
          setScope(k);
        }}
        aria-current={route.scope === k ? "page" : undefined}
      >
        <ScopeMark scope={k} />
        <span title={folder(k)}>{folder(k)}</span>
        <span className="nav-count">{n(groups.get(k)?.count ?? 0)}</span>
      </button>
    );
  }
  return (
    <nav aria-label={t.scope}>
      <h2 className="stat-eyebrow">{t.library}</h2>
      <a className="nav-item back-library" href={libraryURL}>
        <ArrowLeft size={17} />
        <span>{t.myLinks}</span>
      </a>
      {entry("all")}
      {entry("fav")}
      {entry("0")}
      {db.folders.length > 1 && (
        <div className="rail-folders">
          <h2 className="stat-eyebrow">{t.folders}</h2>
        </div>
      )}
      {db.folders.slice(1).map((f) => entry(f.id))}
    </nav>
  );
}
export function Sidebar() {
  const { t, dialog } = useAnalytics();
  return (
    <aside>
      <div className="rail">
        <Folders />
        <div className="rail-foot">
          <div className="rail-art">
            <LinkArt />
          </div>
          <button className="how" onClick={() => dialog("info")}>
            <CircleHelp size={16} />
            {t.methodology}
          </button>
        </div>
      </div>
    </aside>
  );
}

function InfoPanel() {
  const { t } = useAnalytics();
  return (
    <div className="how-panel">
      {[
        { icon: MousePointerClick, name: t.clicks, body: t.what },
        { icon: CalendarDays, name: t.period, body: t.timeNote + " " + t.retention },
        { icon: Split, name: t.tests, body: t.testsNote + " " + t.trafficNote },
        { icon: ShieldCheck, name: t.privacy, body: t.aggregates },
      ].map((s) => (
        <section key={s.name}>
          <h3>
            <s.icon size={17} />
            {s.name}
          </h3>
          <p>{s.body}</p>
        </section>
      ))}
    </div>
  );
}
function Choose() {
  const { t, stats, experiment, update, dialog, n } = useAnalytics();
  return (
    <div className="choices tests-list">
      {stats.tests.map((l) => {
        const active = breakdown(l, stats).find((s) => s.current)!;
        return (
          <button
            key={l.id}
            data-test={l.id}
            aria-pressed={l === experiment}
            onClick={() => {
              update({ exp: l.id });
              dialog(null);
            }}
          >
            <Logo link={l} />
            <span className="row-name">
              <b>{l.title}</b>
              <small>{shortURL(l)}</small>
            </span>
            <span className="stat-count">
              {n(active.total)} {active.total === 1 ? t.singular : t.plural}
            </span>
            {l === experiment ? <Check size={16} /> : <ChevronRight size={16} />}
          </button>
        );
      })}
    </div>
  );
}
function Export() {
  const { t, route, stats: s, ranked, dialog, lang, iso, folder } = useAnalytics();
  const compare = s.comparable && route.compare;
  const rows = route.list ? ranked : s.rows;
  const tests = rows
    .filter((r) => r.link.splits)
    .flatMap(({ link: l }) =>
      breakdown(l, s)
        .filter((e) => e.from < e.until)
        .flatMap((e) =>
          e.rows.map((v) => [
            l.title,
            shortURL(l),
            iso(e.from),
            iso(e.until - 1),
            e.current ? t.currentConfig : t.oldConfig,
            e.revision,
            v.name,
            v.clicks,
            share(v.clicks, e.total)?.toFixed(2) ?? null,
            Number(v.weight.toFixed(3)),
          ]),
        ),
    );
  function save(kind: "daily" | "links" | "tests") {
    const content =
      kind === "daily"
        ? [
            [
              t.day + " UTC",
              t.clicks,
              ...(compare ? [t.previous + " UTC", t.clicks + " · " + t.previous] : []),
            ],
            ...s.timeline.map((p) => [
              iso(p.day),
              p.count,
              ...(compare ? [iso(p.previousDay), p.past] : []),
            ]),
          ]
        : kind === "links"
          ? [
              [
                t.name,
                "URL",
                t.folder,
                t.status,
                t.start + " UTC",
                t.end + " UTC",
                t.clicks,
                ...(compare ? [t.previous] : []),
                t.lifetime,
              ],
              ...rows.map(({ link: l, clicks, prev }) => [
                l.title,
                shortURL(l),
                folder(l.folder),
                t[l.state],
                s.measured ? iso(s.from) : null,
                s.measured ? iso(s.end - 1) : null,
                s.measured ? clicks : null,
                ...(compare ? [prev] : []),
                l.lifetime,
              ]),
            ]
          : [
              [
                t.name,
                "URL",
                t.start + " UTC",
                t.end + " UTC",
                t.status,
                t.revision,
                t.variant,
                t.clicks,
                t.actual + " (%)",
                t.expected + " (%)",
              ],
              ...tests,
            ];
    const blob = new Blob([csv(content)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download =
      "linkup-" +
      kind +
      "-" +
      (s.current?.slug || route.scope).replace(/[^a-z0-9_-]/gi, "_").slice(0, 64) +
      "-" +
      iso(s.start) +
      "_" +
      iso(s.end - 1) +
      "-" +
      lang +
      ".csv";
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    dialog(null);
  }
  return (
    <>
      <p className="intro">
        {s.current?.title || folder(route.scope)} · {iso(s.start)} – {iso(s.end - 1)} UTC
      </p>
      <div className="choices">
        {!route.list && (
          <button data-export="daily" onClick={() => save("daily")}>
            <CalendarDays size={17} />
            <span>{t.exportDaily}</span>
            <Download size={17} />
          </button>
        )}
        <button data-export="links" onClick={() => save("links")}>
          <FileSpreadsheet size={17} />
          <span>{t.exportList}</span>
          <Download size={17} />
        </button>
        {!!tests.length && (
          <button data-export="tests" onClick={() => save("tests")}>
            <Split size={17} />
            <span>{t.exportTests}</span>
            <Download size={17} />
          </button>
        )}
      </div>
      <p className="caption">{!s.measured ? t.pendingBody : t.aggregates}</p>
    </>
  );
}

export function Overlay() {
  const { t, modal, dialog } = useAnalytics();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    const origin = document.activeElement;
    node.showModal();
    document.documentElement.classList.add("frozen");
    return () => {
      node.close();
      document.documentElement.classList.remove("frozen");
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);
  if (!modal) return null;
  const title = {
    scope: t.scope,
    info: t.methodology,
    tests: t.chooseExp,
    export: t.download,
  }[modal];
  return (
    <dialog
      aria-labelledby="modal-title"
      ref={ref}
      className="modal"
      data-modal={modal}
      onCancel={(e) => {
        e.preventDefault();
        dialog(null);
      }}
      onClick={(e) => {
        if (e.target === ref.current) dialog(null);
      }}
    >
      <div className="modal-inside">
        <header>
          <h2 id="modal-title">{title}</h2>
          <button className="icon-btn" aria-label={t.close} onClick={() => dialog(null)}>
            <X size={19} />
          </button>
        </header>
        {modal === "info" ? (
          <InfoPanel />
        ) : modal === "scope" ? (
          <Folders />
        ) : modal === "tests" ? (
          <Choose />
        ) : modal === "export" ? (
          <Export />
        ) : null}
      </div>
    </dialog>
  );
}
