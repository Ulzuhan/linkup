import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  LockKeyhole,
  Pause,
  Pencil,
  Play,
  QrCode,
  Star,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  colors,
  states,
  extraFilters,
  useI18n,
  useLibrary,
  protocol,
  isClosed,
  type Link,
  type Panel,
  type Color,
  type Folder as FolderData,
  type State,
  type Extra,
} from "./model";
import { Logo } from "./marks";
import { CopyButton, FolderName, Spark, Status } from "./components";
import { Side, SortOptions } from "./Library";
import { words as editorWords } from "../editor/i18n";
type DrawerPanel = Exclude<Panel, { kind: "form" }>;
import { cfg, useText } from "../ui";
import { hostFor } from "./model";

function Footer({
  label,
  action,
  disabled = false,
  danger = false,
}: {
  label: string;
  action?: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { t } = useI18n(),
    { mutating, back } = useLibrary();
  return (
    <div className="dialog-actions">
      <button type="button" className="button secondary" disabled={mutating} onClick={back}>
        {t.cancel}
      </button>
      <button
        type={action ? "button" : "submit"}
        className={"button " + (danger ? "destructive" : "primary")}
        disabled={mutating || disabled}
        onClick={action}
      >
        {label}
      </button>
    </div>
  );
}
function FolderEditor({ folder }: { folder?: FolderData }) {
  const { t } = useI18n(),
    { commit } = useLibrary();
  const [name, setName] = useState(folder?.name || "");
  const [color, setColor] = useState<Color>(folder?.color || "purple");
  return (
    <form
      className="panel-form"
      onSubmit={(e) => {
        e.preventDefault();
        commit({ action: folder ? "rename" : "folder", name, color, folder: folder?.id });
      }}
    >
      <label className="field">
        {t.folderTitle}
        <input
          data-initial
          placeholder={t.folderPlaceholder}
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={36}
          required
        />
      </label>
      <fieldset className="palette">
        <legend>{t.folderColor}</legend>
        <div>
          {colors.map((key) => (
            <button
              type="button"
              className={"tone " + key}
              key={key}
              title={t[key]}
              aria-label={t[key]}
              aria-pressed={color === key}
              onClick={() => setColor(key)}
            >
              {color === key && <Check size={17} />}
            </button>
          ))}
        </div>
      </fieldset>
      <Footer label={folder ? t.save : t.newFolder} disabled={!name.trim()} />
    </form>
  );
}
function Move({ item }: { item?: Link }) {
  const { t, phrase } = useI18n(),
    { v, batch, commit } = useLibrary();
  const [target, set] = useState<string | null>(item ? item.folder : null);
  return (
    <>
      <p className="explainer elide">
        {item ? item.title : batch.count === 1 ? t.single : phrase("selected", batch.count)}
      </p>
      <div className="options move-list">
        {v.folders.map((f) => (
          <button
            key={f.id}
            type="button"
            data-move={f.id}
            aria-pressed={target === f.id}
            onClick={() => set(f.id)}
          >
            {f.id ? <Folder className={"tone " + f.color} /> : <FolderOpen />}
            <span>{f.id ? f.name : t.none}</span>
            {target === f.id && <Check />}
          </button>
        ))}
      </div>
      <Footer
        label={t.move}
        disabled={target === null || target === item?.folder}
        action={() =>
          commit({
            action: "move",
            ...(item ? { ids: [item.id] } : batch.payload),
            folder: target!,
          })
        }
      />
    </>
  );
}
function Filters() {
  const { t } = useI18n(),
    { q, update, close } = useLibrary();
  const [state, setState] = useState<State | "">(q.state);
  const [extra, setExtra] = useState<Extra | "">(q.extra);
  return (
    <form
      className="panel-form"
      onSubmit={(e) => {
        e.preventDefault();
        close();
        update({ state, extra });
      }}
    >
      <label className="field">
        {t.status}
        <span className="select">
          <select value={state} onChange={(e) => setState(e.target.value as State | "")}>
            <option value="">{t.anyState}</option>
            {states.map((key) => (
              <option key={key} value={key}>
                {t[`s${key}`]}
              </option>
            ))}
          </select>
          <ChevronDown />
        </span>
      </label>
      <fieldset>
        <legend>{t.refine}</legend>
        <div className="options filter-options">
          {(["", ...extraFilters] as const).map((key) => (
            <button
              type="button"
              data-extra={key}
              key={key}
              aria-pressed={key === extra}
              onClick={() => setExtra(key)}
            >
              {key ? t[key] : t.extraAll}
              {extra === key && <Check />}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="dialog-actions">
        <button
          type="button"
          className="text-btn"
          onClick={() => {
            close();
            update({ state: "", extra: "" });
          }}
        >
          {t.clear}
        </button>
        <button type="submit" className="button primary">
          {t.apply}
        </button>
      </div>
    </form>
  );
}
function Activity() {
  const { v, q } = useLibrary(),
    { t, n, phrase, lang } = useI18n();
  const max = Math.max(1, ...v.chart.map((item) => item.clicks));
  return (
    <>
      <div className="chart-hero">
        <Spark values={v.chart} />
        <p>{v.found === 1 ? t.single : phrase("count", v.found)}</p>
        <strong>{n(v.clicks)}</strong>
        <span>{t.totalClicks}</span>
      </div>
      <a
        className="button report-action"
        href={"/?" + new URLSearchParams({ lang, analytics: "1", scope: q.scope })}
      >
        <ChartNoAxesCombined size={17} />
        {t.analytics}
      </a>
      <h3 className="chart-title">{t.last14}</h3>
      <p className="explainer">{t.chartHelp}</p>
      <ol className="click-samples">
        {v.chart.map((a) => {
          const url = hostFor(a.domain) + "/" + a.slug;
          return (
            <li key={url}>
              <span title={url} className="elide">
                {url}
              </span>
              <b>{n(a.clicks)}</b>
              <progress max={max} value={a.clicks} aria-label={url} aria-valuetext={n(a.clicks)} />
            </li>
          );
        })}
      </ol>
    </>
  );
}
function QR({ row }: { row: Link }) {
  const { t } = useI18n(),
    common = useText();
  const base = "/api/links/" + encodeURIComponent(row.id) + "/qr.";
  const url = protocol(row);
  const params = new URLSearchParams({ url, title: row.title, from: "linkup" });
  return (
    <div className="qr-preview">
      <img width="216" height="216" src={base + "png"} alt={t.qr + " · " + row.title} />
      <div className="mono">{url}</div>
      <p className="explainer">{t.qrInfo}</p>
      <div className="qr-actions">
        {["png", "svg"].map((ext) => (
          <a
            key={ext}
            className={"button " + (ext === "png" ? "primary" : "secondary")}
            href={base + ext}
            download={"linkup-" + row.slug + "." + ext}
          >
            <Download />
            {ext.toUpperCase()}
          </a>
        ))}
      </div>
      {cfg.forge && (
        <a
          target="_blank"
          className="text-btn"
          rel="noreferrer"
          href={cfg.forge + "/new?" + params}
        >
          {common.design}
          <ArrowRight size={15} />
        </a>
      )}
    </div>
  );
}
function Details({ row }: { row: Link }) {
  const { v, q, commit, open, mutating } = useLibrary(),
    { t, n, date, phrase, lang } = useI18n();
  const notes = editorWords(useI18n().lang);
  const url = protocol(row);
  const closed = isClosed(row);
  const pause = row.status === "active";
  const blocked = !!row.max && row.clicks >= row.max;
  const remaining = Math.max(0, row.max - row.clicks);
  const fav = row.favorite ? t.unfavorite : t.favorite;
  const edit = () => open({ kind: "form", item: row });
  return (
    <div className="record">
      <div className="record-heading">
        <Logo name={row.logo} dest={row.dest} />
        <div>
          <h3>{row.title}</h3>
          <Status state={row.status} />
        </div>
        <button
          title={fav}
          aria-label={fav}
          className={"icon-btn " + (row.favorite ? "starred" : "")}
          onClick={() => commit({ action: "favorite", ids: [row.id] })}
        >
          <Star size={18} />
        </button>
      </div>
      <div className="record-url">
        <span>{url}</span>
      </div>
      <div className="record-quick">
        <CopyButton value={url} big />
        <button className="button secondary" onClick={() => open({ kind: "qr", item: row })}>
          <QrCode />
          {t.qr}
        </button>
      </div>
      <div className="destination">
        <div>
          <h4>{t.dest}</h4>
          <p>{row.dest}</p>
        </div>
        <CopyButton value={row.dest} dest />
      </div>
      {row.status !== "active" && (
        <div className={"state-note " + row.status}>
          <p>
            {closed
              ? row.expires && (row.raw.expires_at || 0) * 1000 <= Date.now()
                ? t.expiredNote
                : t.spentNote
              : t.pausedNote}
          </p>
          {closed && (
            <button onClick={edit}>
              {t.editLimits}
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      )}
      <section className="record-total">
        <div>
          <h4>{t.totalClicks}</h4>
          <strong>
            {n(row.clicks)}
            {row.max > 0 && <small> / {n(row.max)}</small>}
          </strong>
        </div>
        <div>
          <h4>{t.last}</h4>
          <span>{row.last ? date(row.last, true) : t.noClicks}</span>
        </div>
        {row.max > 0 && (
          <div className={"usage " + (blocked ? "spent" : "active")}>
            <progress aria-label={t.max} max={row.max} value={row.clicks} />
            <span>{remaining === 1 ? t.oneLeft : phrase("left", remaining)}</span>
          </div>
        )}
      </section>
      <a
        className="button report-action"
        href={"/?" + new URLSearchParams({ lang, analytics: "1", scope: q.scope, link: row.id })}
      >
        <ChartNoAxesCombined size={17} />
        {t.analytics}
      </a>
      {!!row.raw.ab_variants?.length && (
        <details className="split-totals">
          <summary>A/B · {t.clicks}</summary>
          {row.raw.ab_variants.map((a, i) => (
            <div key={i}>
              <span>{a.name}</span>
              <b>{n(a.click_count)}</b>
            </div>
          ))}
        </details>
      )}
      {!!row.raw.variant_history?.length && (
        <details className="split-totals">
          <summary>{notes.archived}</summary>
          {row.raw.variant_history.map((a) => (
            <div key={a.name}>
              <span>{a.name}</span>
              <b>{n(a.click_count)}</b>
            </div>
          ))}
          <p className="explainer">{notes.archivedNote}</p>
        </details>
      )}
      <dl className="props">
        <div>
          <dt>{t.folder}</dt>
          <dd>
            <button className="folder-jump" onClick={() => open({ kind: "move", item: row })}>
              <FolderName v={v} id={row.folder} />
              <ChevronRight size={14} />
            </button>
          </dd>
        </div>
        <div>
          <dt>{t.created}</dt>
          <dd>{date(row.created)}</dd>
        </div>
        <div>
          <dt>{t.expiration}</dt>
          <dd>{row.expires ? date(row.raw.expires_at! * 1000, true) : t.noDate}</dd>
        </div>
        <div>
          <dt>{t.max}</dt>
          <dd>{row.max ? n(row.max) : t.unlimited}</dd>
        </div>
        {row.pin && (
          <div>
            <dt>{t.pin}</dt>
            <dd>
              <LockKeyhole size={15} />
            </dd>
          </div>
        )}
        {row.tags?.length > 0 && (
          <div>
            <dt>{t.tags}</dt>
            <dd className="tags">
              {row.tags.map((s, i) => (
                <span key={i}>#{s}</span>
              ))}
            </dd>
          </div>
        )}
      </dl>
      <div className="record-actions">
        <button type="button" className="button secondary" onClick={edit}>
          <Pencil />
          {t.edit}
        </button>
        {!closed && (
          <button
            type="button"
            className="button secondary"
            disabled={mutating}
            onClick={() => commit({ action: pause ? "pause" : "resume", ids: [row.id] })}
          >
            {pause ? <Pause /> : <Play />}
            {pause ? t.pause : t.resume}
          </button>
        )}
        <button
          type="button"
          className="icon-btn danger"
          aria-label={t.delete}
          title={t.delete}
          onClick={() => open({ kind: "delete", item: row })}
        >
          <Trash2 />
        </button>
      </div>
    </div>
  );
}
function Content({ p }: { p: DrawerPanel }) {
  const { batch, open, update, commit, close } = useLibrary(),
    { t } = useI18n();
  switch (p.kind) {
    case "library":
      return (
        <>
          <Side mobile />
          <button
            type="button"
            className="button secondary mobile-add"
            onClick={() => open({ kind: "folder" })}
          >
            <FolderPlus />
            {t.addFolder}
          </button>
        </>
      );
    case "sort":
      return (
        <div className="options">
          <SortOptions
            select={(sort) => {
              close();
              update({ sort });
            }}
          />
        </div>
      );
    case "filters":
      return <Filters />;
    case "chart":
      return <Activity />;
    case "details":
      return <Details row={p.item} />;
    case "qr":
      return <QR row={p.item} />;
    case "manual":
      return (
        <>
          <p className="explainer">{t.copyManually}</p>
          <input
            data-initial
            readOnly
            value={p.value}
            aria-label={t.copy}
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      );
    case "folder":
      return <FolderEditor folder={p.folder} />;
    case "move":
      return <Move item={p.item} />;
    case "removeFolder":
      return (
        <>
          <strong className="confirm-name">{p.folder?.name}</strong>
          <p className="explainer">{t.removeFolderBody}</p>
          <Footer
            action={() => commit({ action: "removeFolder", folder: p.folder?.id })}
            danger
            label={t.removeFolder}
          />
        </>
      );
    case "delete":
      return (
        <>
          <strong className="confirm-name">{p.item.title}</strong>
          <p className="mono delete-address">
            {hostFor(p.item.raw.domain)}/{p.item.slug}
          </p>
          <p className="explainer">{t.deleteBody}</p>
          <Footer
            label={t.delete}
            danger
            action={() => commit({ action: "delete", ids: [p.item.id] })}
          />
        </>
      );
    case "import":
      return null;
    case "pause":
    case "resume":
      return (
        <>
          <p className="explainer">{p.kind === "pause" ? t.pauseBody : t.resumeBody}</p>
          <Footer
            label={t[p.kind]}
            action={() => commit({ action: p.kind as "pause" | "resume", ...batch.payload })}
          />
        </>
      );
  }
}
export function Dialog({
  panel: p,
  nested,
  children,
}: {
  panel: DrawerPanel;
  nested: boolean;
  children: ReactNode;
}) {
  const { close, back, mutating, batch, error, clearError } = useLibrary(),
    { t, phrase } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null),
    body = useRef<HTMLDivElement>(null);
  const clickedBackdrop = useRef(false);
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current!;
    body.current?.scrollTo(0, 0);
    const target =
      el.querySelector<HTMLElement>("[data-initial]") ||
      el.querySelector<HTMLElement>("#modal-title");
    target?.focus({ preventScroll: true });
  }, [p]);
  useLayoutEffect(() => {
    if (error) dialog.current?.querySelector<HTMLElement>("[role=alert]")?.focus();
  }, [error]);
  const title = () => {
    switch (p.kind) {
      case "move":
        return t.moveTo;
      case "folder":
        return p.folder ? t.rename : t.addFolder;
      case "chart":
        return t.activity;
      case "import":
        return "";
      case "manual":
        return t.copy;
      case "pause":
        return batch.active === 1 ? t.pauseOne : phrase("pauseMany", batch.active);
      case "resume":
        return batch.paused === 1 ? t.resumeOne : phrase("resumeMany", batch.paused);
      default:
        return t[p.kind];
    }
  };
  return (
    <dialog
      ref={dialog}
      data-kind={p.kind}
      aria-labelledby="modal-title"
      className={p.kind === "details" ? "drawer" : "modal"}
      onCancel={(e) => {
        e.preventDefault();
        if (!mutating) back();
      }}
      onPointerDown={(e) => {
        clickedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (!mutating && clickedBackdrop.current && e.target === e.currentTarget) close();
      }}
    >
      <div className="dialog-frame">
        <div className="dialog-heading">
          {nested && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t.back}
              disabled={mutating}
              onClick={back}
            >
              <ArrowLeft />
            </button>
          )}
          <h2 id="modal-title" tabIndex={-1}>
            {title()}
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label={t.close}
            disabled={mutating}
            onClick={close}
          >
            <X />
          </button>
        </div>
        <div
          ref={body}
          className="dialog-body"
          tabIndex={p.kind === "chart" ? 0 : undefined}
          role={p.kind === "chart" ? "region" : undefined}
          aria-label={p.kind === "chart" ? t.last14 : undefined}
          key={p.kind}
          onInput={clearError}
        >
          {error && (
            <div className="error-msg" tabIndex={-1} role="alert">
              <TriangleAlert size={17} />
              {t[error]}
            </div>
          )}
          <Content p={p} />
        </div>
      </div>
      {children}
    </dialog>
  );
}
