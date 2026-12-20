import { toggle, noSelection } from "./selection";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Link2,
  ChartNoAxesCombined,
  Star,
  FolderOpen,
  Plus,
  Folder,
  FolderInput,
  Upload,
  Download,
  Settings,
  Ellipsis,
  FolderPen,
  Trash2,
  Play,
  Pause,
  X,
  MousePointerClick,
  CircleCheck,
  CirclePause,
  Clock3,
  Gauge,
  Search,
  SlidersHorizontal,
  Folders,
  ArrowUpDown,
} from "lucide-react";
import {
  useLibrary,
  useI18n,
  states,
  sorts,
  linkedFolder,
  defaults,
  type Order,
  type State,
} from "./model";
import { Spark, Floating, Tick } from "./components";
import { LinkArt } from "../LinkArt";
import { useText } from "../ui";
const icons = { active: CircleCheck, paused: CirclePause, expired: Clock3, spent: Gauge };

export function Side({ mobile = false }: { mobile?: boolean }) {
  const { v, q, setScope, open } = useLibrary(),
    { t, n, lang } = useI18n();
  const common = useText();
  const scope = v.folders.some((f) => f.id===q.scope && f.id!=="0") ? "&folder="+encodeURIComponent(q.scope) : "";
  const item = (scope: string, name: string, amount: number, icon: React.ReactNode) => (
    <button
      type="button"
      className="nav-item"
      aria-current={q.scope === scope ? "page" : undefined}
      data-scope={scope}
      key={scope}
      onClick={() => setScope(scope)}
    >
      {icon}
      <span className="elide" title={name}>
        {name}
      </span>
      <span className="nav-count">{n(amount)}</span>
    </button>
  );
  return (
    <div className="rail">
      <nav aria-label={t.library}>
        {!mobile && <h2 className="eyebrow">{t.library}</h2>}
        {item("all", t.all, v.total, <Link2 size={18} />)}
        {item("fav", t.fav, v.favorites, <Star size={18} />)}
        {item("0", t.none, v.folders[0].count, <FolderOpen size={18} />)}
        <a
          className="nav-item analytics-entry"
          href={"/?" + new URLSearchParams({ lang, analytics: "1", scope: q.scope })}
        >
          <ChartNoAxesCombined size={18} />
          <span>{t.analytics}</span>
        </a>
      </nav>
      <section className="rail-folders" aria-label={t.folders}>
        <div className="rail-heading">
          <h2 className="eyebrow">{t.folders}</h2>
          {!mobile && (
            <button
              className="icon-btn"
              aria-label={t.addFolder}
              title={t.addFolder}
              onClick={() => open({ kind: "folder" })}
            >
              <Plus size={17} />
            </button>
          )}
        </div>
        <div className="folder-list">
          {v.folders
            .slice(1)
            .map((f) =>
              item(
                String(f.id),
                f.name,
                f.count,
                <Folder size={17} className={"tone " + f.color} />,
              ),
            )}
        </div>
      </section>
      <div className="rail-foot">
        {!mobile && (
          <div className="rail-art">
            <LinkArt />
          </div>
        )}
        <div className="rail-tools">
          <a href={"/settings?tab=import"+scope} aria-label={common.importCsv}>
            <Upload size={16} />
            <span>{common.importCsv}</span>
          </a>
          <a
            href={"/settings?tab=export"+scope}
            title={common.exportCsv}
            aria-label={common.exportCsv}
          >
            <Download size={16} />
          </a>
          <a href="/settings" title={common.settings} aria-label={common.settings}>
            <Settings size={16} />
          </a>
        </div>
      </div>
    </div>
  );
}
export function Headline() {
  const { v, q, open } = useLibrary(),
    { t, n } = useI18n();
  const f = linkedFolder(v, q.scope);
  const title = q.scope === "all" ? t.links : q.scope === "fav" ? t.fav : f.id ? f.name : t.none;
  const total = q.scope === "all" ? v.total : q.scope === "fav" ? v.favorites : f.count;
  return (
    <div className="headline">
      <div className="heading">
        <button
          className="icon-btn mobile-library"
          aria-label={t.openLibrary}
          title={t.openLibrary}
          onClick={() => open({ kind: "library" })}
        >
          <Folders size={20} />
        </button>
        <h1 title={title}>{title}</h1>
        <span className="counter">{n(total)}</span>
        {!!f.id && (
          <Floating
            label={t.more + " · " + title}
            trigger={<Ellipsis size={18} />}
            className="icon-btn"
            align="left"
          >
            <button onClick={() => open({ kind: "folder", folder: f })}>
              <FolderPen />
              {t.rename}
            </button>
            <button className="danger" onClick={() => open({ kind: "removeFolder", folder: f })}>
              <Trash2 />
              {t.removeFolder}
            </button>
          </Floating>
        )}
      </div>
      <button
        type="button"
        className="button primary new-link"
        title={t.new}
        onClick={() => open({ kind: "form" })}
      >
        <Plus size={19} />
        <span className="wide-new">{t.new}</span>
        <span className="short-new">{t.add}</span>
      </button>
    </div>
  );
}
export function Overview() {
  const { v, q, update, open } = useLibrary(),
    { t, n } = useI18n();
  const label = (status: State) => t[`s${status}`];
  return (
    <section className="overview surface" aria-label={t.activity}>
      <button
        className="metric metric-clicks"
        onClick={() => open({ kind: "chart" })}
        title={t.last14}
      >
        <span className="click-info">
          <span className="metric-label">
            <MousePointerClick size={16} />
            {t.totalClicks}
          </span>
          <b>{n(v.clicks)}</b>
        </span>
        <Spark values={v.chart} />
        <span className="sr">{t.activity}</span>
      </button>
      {states.map((status) => {
        const I = icons[status],
          active = q.state === status;
        return (
          <button
            key={status}
            type="button"
            data-state={status}
            className={"metric state-metric " + status}
            aria-pressed={active}
            title={active ? t.anyState : label(status)}
            onClick={() => update({ state: active ? "" : status })}
          >
            <span className="metric-symbol">
              <I size={19} />
            </span>
            <span className="metric-info">
              <span className="metric-label">
                {status === "spent" ? (
                  <>
                    <span className="spent-full">{t.sspent}</span>
                    <span className="spent-short">{t.shortSpent}</span>
                  </>
                ) : (
                  label(status)
                )}
              </span>
              <b>{n(v.counts[status])}</b>
            </span>
          </button>
        );
      })}
    </section>
  );
}
export function SortOptions({ select }: { select: (s: Order) => void }) {
  const { t } = useI18n(),
    { q } = useLibrary();
  return (
    <>
      {sorts.map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={q.sort === key}
          data-order={key}
          onClick={() => select(key)}
        >
          {t[key]}
          {q.sort === key && <Check />}
        </button>
      ))}
    </>
  );
}
function SearchBox() {
  const { t } = useI18n(),
    { q, update } = useLibrary();
  const [value, setValue] = useState(q.q);
  const [compact, setCompact] = useState(() => window.innerWidth <= 635);
  useEffect(() => {
    const mq = matchMedia("(max-width:635px)");
    const sync = () => setCompact(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setValue(q.q);
  }, [q.q]);
  useEffect(() => {
    if (q.q === value) return;
    const id = setTimeout(() => update({ q: value }), 160);
    return () => clearTimeout(id);
  }, [q.q, value, update]);
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if (
        e.key !== "/" ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        document.querySelector("dialog[open],.link-editor") ||
        /INPUT|TEXTAREA|SELECT/.test((e.target as Element)?.tagName)
      )
        return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener("keydown", focus);
    return () => document.removeEventListener("keydown", focus);
  }, []);
  const clear = () => {
    setValue("");
    update({ q: "" });
    input.current?.focus();
  };
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        update({ q: value });
      }}
    >
      <Search size={18} />
      <input
        type="search"
        ref={input}
        value={value}
        aria-label={t.search}
        placeholder={compact ? t.searchSmall : t.search}
        maxLength={160}
        autoComplete="off"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === "Escape") clear();
        }}
        onChange={(e) => setValue(e.target.value)}
      />
      {value ? (
        <button type="button" className="icon-btn" onClick={clear} aria-label={t.clearSearch}>
          <X size={16} />
        </button>
      ) : (
        <kbd aria-hidden="true">/</kbd>
      )}
    </form>
  );
}
function BatchBar() {
  const { t, phrase } = useI18n(),
    { v, batch, setSel, open } = useLibrary();
  const page = batch.pageCount === v.items.length;
  return (
    <div className="batch" aria-live="polite">
      <div className="batch-info">
        <button
          className="icon-btn"
          title={t.deselect}
          aria-label={t.deselect}
          onClick={() => setSel(noSelection)}
        >
          <X size={16} />
        </button>
        <b>{batch.count === 1 ? t.oneSelected : phrase("selected", batch.count)}</b>
        {page && v.found > batch.count && (
          <button className="text-btn" onClick={() => setSel({ all: true, marked: {} })}>
            {phrase("selectAll", v.found)}
          </button>
        )}
      </div>
      <div className="batch-actions">
        <button onClick={() => open({ kind: "move" })}>
          <FolderInput />
          {t.move}
        </button>
        <button disabled={!batch.active} onClick={() => open({ kind: "pause" })}>
          <Pause />
          {t.pause}
        </button>
        <button disabled={!batch.paused} onClick={() => open({ kind: "resume" })}>
          <Play />
          {t.resume}
        </button>
      </div>
    </div>
  );
}
export function PageToggle() {
  const { v, batch, sel, setSel } = useLibrary(),
    { t } = useI18n();
  const checked = batch.pageCount === v.items.length && v.items.length > 0;
  return (
    <Tick
      label={t.choosePage}
      checked={checked}
      partial={!!batch.pageCount && !checked}
      disabled={!v.items.length}
      change={() => setSel(toggle(sel, v.items, !checked))}
    />
  );
}
export function Toolbar() {
  const { t, n, phrase } = useI18n(),
    { v, q, update, batch, open } = useLibrary();
  const filters = Number(!!q.state) + Number(!!q.extra);
  return (
    <>
      <div className="tools">
        <SearchBox />
        <button
          className="button secondary filter-btn"
          aria-label={t.filters}
          title={t.filters}
          onClick={() => open({ kind: "filters" })}
        >
          <SlidersHorizontal size={16} />
          <span>{t.filters}</span>
          {!!filters && <b>{filters}</b>}
        </button>
        <Floating
          className="button secondary order"
          label={t.sort + " · " + t[q.sort]}
          trigger={
            <>
              <ArrowDownWideNarrow size={17} />
              <span>{t[q.sort]}</span>
              <ChevronDown size={14} />
            </>
          }
        >
          <SortOptions select={(sort) => update({ sort })} />
        </Floating>
        <button
          className="button secondary sort-small"
          aria-label={t.sort + " · " + t[q.sort]}
          title={t.sort}
          onClick={() => open({ kind: "sort" })}
        >
          <ArrowUpDown size={17} />
        </button>
      </div>
      {!!(filters || q.q) && (
        <div className="applied">
          <span>{v.found === 1 ? t.single : phrase("count", v.found)}</span>
          {!!q.state && (
            <button onClick={() => update({ state: "" })}>
              {t[`s${q.state}`]}
              <X size={13} />
            </button>
          )}
          {!!q.extra && (
            <button onClick={() => update({ extra: "" })}>
              {t[q.extra]}
              <X size={13} />
            </button>
          )}
          <button
            className="text-btn"
            onClick={() => update({ state: defaults.state, extra: "", q: "" })}
          >
            {t.clear}
          </button>
        </div>
      )}
      {!!batch.count && <BatchBar />}
      {!!v.found && (
        <div className="compact-summary">
          <PageToggle />
          <span>
            {n((v.page - 1) * v.size + 1)}–{n(Math.min(v.page * v.size, v.found))} {t.of}{" "}
            {n(v.found)}
          </span>
          <button aria-label={t.sort + " · " + t[q.sort]} onClick={() => open({ kind: "sort" })}>
            {t[q.sort]}
            <ChevronDown size={13} />
          </button>
        </div>
      )}
      <div className="sr" role="status">
        {v.found === 1 ? t.single : phrase("count", v.found)} · {t.page} {n(v.page)}
      </div>
    </>
  );
}
