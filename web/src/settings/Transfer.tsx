import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  CircleCheck,
  Download,
  FileSpreadsheet,
  FolderOpen,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  Undo2,
  Upload,
} from "lucide-react";
import { type Lang } from "../i18n";
import { api, failure, type Folder } from "../model";
import { cfg, ErrorNote, useText } from "../ui";
import { words, type Key } from "./i18n";
import { Mapping, ReviewTable } from "./Review";
import {
  download,
  example,
  issues,
  selection,
  template,
  transfer,
  upload,
  type Options,
  type Result,
  type Review,
} from "./csv";

type Props = { lang: Lang; folder: string; section: "import" | "export" };
type ErrorLabel = Key | "session" | "rate";
export function Transfer({ lang, section, folder }: Props) {
  const c = useText(),
    t = words(lang);
  const [folders, setFolders] = useState<Folder[]>();
  const [chosen, setChosen] = useState(folder);
  const [error, fail] = useState<ReturnType<typeof failure>>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const cancel = new AbortController();
    api<{ folders: Folder[] | null }>("folders?scope=mine", "GET", undefined, cancel.signal)
      .then((data) => {
        if (cancel.signal.aborted) return;
        const list = data.folders || [];
        setFolders(list);
        if (!list.some((f) => f.id === folder)) setChosen("");
      })
      .catch((e) => {
        if (!cancel.signal.aborted) fail(failure(e));
      });
    return () => cancel.abort();
  }, [folder, attempt]);
  if (error)
    return (
      <div className="st-panel">
        <ErrorNote error={error} />
        <button
          type="button"
          className="st-btn"
          onClick={() => {
            fail(undefined);
            retry((a) => a + 1);
          }}
        >
          {c.retry}
        </button>
      </div>
    );
  if (!folders)
    return (
      <p className="st-note" role="status">
        {c.loading}
      </p>
    );
  const picker = (change: (v: string) => void, disabled: boolean) => (
    <label className="folder-choose">
      <span>{section === "import" ? t.pickFolder : t.scope}</span>
      <span>
        <FolderOpen size={17} />
        <select value={chosen} disabled={disabled} onChange={(e) => change(e.target.value)}>
          <option value="">{section === "import" ? c.noFolder : t.all}</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
  if (section === "export")
    return <Export lang={lang} folder={chosen} picker={picker} choose={setChosen} />;
  return <Import lang={lang} folder={chosen} picker={picker} choose={setChosen} />;
}

type BodyProps = {
  lang: Lang;
  folder: string;
  picker: (change: (v: string) => void, disabled: boolean) => ReactNode;
  choose: (v: string) => void;
};
function Export({ lang, folder, picker, choose }: BodyProps) {
  const t = words(lang),
    c = useText();
  const [format, pick] = useState<"portable" | "stats">("portable");
  const [include, share] = useState(false);
  useEffect(() => {
    const clear = () => share(false);
    clear();
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, [folder]);
  const [message, say] = useState<"privateDownloaded" | "downloaded" | "emptyFile" | "exportFail">();
  const [busy, wait] = useState(false);
  async function save() {
    if (busy) return;
    wait(true);
    say(undefined);
    try {
      const query = new URLSearchParams({ scope: "mine", format, folder });
      const owner = format === "portable" && include ? cfg.exportOwner : undefined;
      share(false);
      const res = await fetch("/api/links/export?" + query, {
        headers: owner ? { "X-LinkUp-Protected-Owner": owner } : {},
        cache: "no-store",
        redirect: "error",
      });
      if (!res.ok || !res.headers.get("content-type")?.includes("text/csv")) throw Error();
      const csv = await res.blob();
      const head = await csv.slice(0, 1024).text();
      if (head.indexOf("\n") === csv.size - 1) {
        say("emptyFile");
        return;
      }
      download(csv, "linkup-" + format + "-" + new Date().toISOString().slice(0, 10) + ".csv");
      say(owner ? "privateDownloaded" : "downloaded");
    } catch {
      say("exportFail");
    } finally {
      wait(false);
    }
  }
  return (
    <section className="st-panel export-panel">
      <h2>{t.choice}</h2>
      <div className="export-options" role="group" aria-label={t.choice}>
        {(["portable", "stats"] as const).map((f) => {
          const Icon = f === "portable" ? FileSpreadsheet : ChartNoAxesCombined;
          return (
            <button
              type="button"
              key={f}
              disabled={busy}
              aria-pressed={format === f}
              onClick={() => {
                share(false);
                pick(f);
                say(undefined);
              }}
            >
              <span className="st-tile">
                <Icon size={23} />
              </span>
              <span>
                <b>{t[f]}</b>
                <span>{t[`${f}Hint`]}</span>
              </span>
              <i>{format === f && <Check size={14} />}</i>
            </button>
          );
        })}
      </div>
      {picker((f) => {
        share(false);
        choose(f);
        say(undefined);
      }, busy)}
      {format === "portable" && cfg.exportOwner && (
        <label className="st-check">
          <input
            type="checkbox"
            checked={include}
            disabled={busy}
            autoComplete="off"
            onChange={(e) => {
              share(e.target.checked);
              say(undefined);
            }}
          />
          {t.protectedRoutes}
        </label>
      )}
      <div className="st-callout" role="status">
        {format === "portable" ? <LockKeyhole size={18} /> : <ChartNoAxesCombined size={18} />}
        <span>
          {format === "stats" ? t.statsNote : include ? t.protectWarning : t.protect}
          {format === "stats" && (
            <a
              className="st-link"
              href={"/?analytics=1" + (folder ? "&scope=" + encodeURIComponent(folder) : "")}
            >
              {t.analytics}
              <ArrowRight size={15} />
            </a>
          )}
        </span>
      </div>
      <div className="st-end">
        <span className="st-note" role="status">
          {message ? t[message] : "CSV · UTF-8"}
        </span>
        <button type="button" className="st-btn primary" disabled={busy} onClick={save}>
          <Download size={17} />
          {busy ? c.loading : t.download}
        </button>
      </div>
    </section>
  );
}

function UploadArt() {
  return (
    <svg
      className="transfer-art"
      width="135"
      height="99"
      viewBox="0 0 135 99"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="csv" x1="23" y1="11" x2="101" y2="87" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--lu-accent)" stopOpacity=".3" />
          <stop offset="1" stopColor="var(--lu-end)" stopOpacity=".1" />
        </linearGradient>
      </defs>
      <g stroke="var(--lu-end)" strokeWidth="1.5">
        <rect
          x="22"
          y="21"
          width="66"
          height="65"
          rx="9"
          transform="rotate(-10 22 21)"
          fill="var(--lu-bg)"
        />
        <path d="M29 37l60-11m-57 26l60-11m-57 26l60-11" opacity=".45" />
      </g>
      <rect
        x="43"
        y="12"
        width="67"
        height="78"
        rx="9"
        fill="var(--surface-strong)"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <rect x="43" y="12" width="67" height="78" rx="9" fill="url(#csv)" />
      <g stroke="currentColor" strokeLinecap="round" strokeWidth="2">
        <path d="M55 26h18m-18 10h42m-42 11h42m-42 11h42m-42 11h18m-18 10h17M66 36v43M82 36v22" />
      </g>
      <g className="upload-badge">
        <circle
          cx="100"
          cy="72"
          r="19"
          fill="var(--lu-accent)"
          stroke="var(--surface-strong)"
          strokeWidth="4"
        />
        <path
          d="M100 80V64m-7 7 7-7 7 7"
          stroke="var(--lu-ink)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}

function UploadPanel({ lang, open, busy }: { lang: Lang; open: (f: File) => void; busy: boolean }) {
  const t = words(lang);
  const picker = useRef<HTMLInputElement>(null);
  const [over, hover] = useState(false);
  return (
    <>
      <div
        className={"drop-pad" + (over ? " is-over" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) hover(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) hover(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          hover(false);
          const f = e.dataTransfer.files[0];
          if (f && !busy) open(f);
        }}
      >
        <input
          type="file"
          ref={picker}
          name="csv"
          aria-label={t.choose}
          hidden
          disabled={busy}
          accept=".csv,.tsv,text/csv,text/tab-separated-values"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) open(f);
            e.target.value = "";
          }}
        />
        <UploadArt />
        <h2>
          <span>{t.drop}</span>
          <span>{t.dropMobile}</span>
        </h2>
        <p>{t.fileLimits}</p>
        <div className="st-action-row">
          <button
            type="button"
            className="st-btn primary"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            <Upload size={17} />
            {t.choose}
          </button>
          <button
            type="button"
            className="st-btn"
            data-example
            disabled={busy}
            onClick={() => open(new File([example], "LinkUp-Atlas.csv", { type: "text/csv" }))}
          >
            {t.try}
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
      <div className="upload-notes">
        <p className="st-note">
          <ShieldCheck size={17} />
          {t.approval}
        </p>
        <button
          type="button"
          className="st-link"
          onClick={() => download(template, "linkup-template.csv")}
        >
          <Download size={15} />
          {t.template}
        </button>
      </div>
      <details className="st-help">
        <summary>
          <ChevronRight size={16} />
          {t.how}
        </summary>
        <p>{t.howHint}</p>
        <code>target_url, slug, title, max_clicks, expires_at, pin, status</code>
        <p>{t.howOther}</p>
        <p>{t.howPins}</p>
      </details>
    </>
  );
}

type Batch = { file: File; options: Options; review: Review };
function Import({ lang, folder, picker, choose }: BodyProps) {
  const t = words(lang),
    c = useText();
  const [batch, setBatch] = useState<Batch>();
  const [result, setResult] = useState<Result>();
  const [skip, setSkip] = useState(new Set<number>());
  const [error, fail] = useState<ErrorLabel>();
  const [pending, wait] = useState<"preview" | "confirm" | "undo">();
  const [mapping, mapDraft] = useState(false),
    [editing, editDraft] = useState(false);
  const [uncertain, freeze] = useState(false);
  const [retry, setRetry] = useState<{ file: File; options: Options }>();
  const abort = useRef<AbortController | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const latest = useRef<Result | undefined>(undefined);
  const step = result ? 2 : batch ? 1 : 0;
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (step > 0) top.current?.focus({ preventScroll: false });
  }, [step]);
  useEffect(() => {
    if (error) feedback.current?.focus();
  }, [error]);
  useEffect(() => {
    if (!pending || pending === "preview") return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pending]);
  const busy = !!pending;
  function reset() {
    if (busy) return;
    mapDraft(false);
    editDraft(false);
    fail(undefined);
    setBatch(undefined);
    setResult(undefined);
    latest.current = undefined;
    setRetry(undefined);
    freeze(false);
    setSkip(new Set());
  }
  function message(e: unknown, fallback: Key): ErrorLabel {
    if (e instanceof Error) {
      if (e.message === "session" || e.message === "rate") return e.message;
      if (Object.hasOwn(t, e.message)) return e.message as Key;
    }
    return fallback;
  }
  async function preview(file: File, options: Options) {
    if (abort.current) return;
    setRetry(undefined);
    if (file.size > 10 * 1024 * 1024) {
      fail("file_too_large");
      return;
    }
    if (!file.size) {
      fail("invalid_csv");
      return;
    }
    const op = new AbortController();
    abort.current = op;
    wait("preview");
    fail(undefined);
    try {
      const review = await transfer<Review>("preview", upload(file, options), op.signal);
      choose(options.folder || "");
      if (!batch || file !== batch.file) setSkip(new Set());
      mapDraft(false);
      editDraft(false);
      setBatch({ file, options, review });
      freeze(false);
    } catch (e) {
      if (!op.signal.aborted) {
        const msg = message(e, "previewFail");
        fail(msg);
        if (msg === "previewFail" || msg === "import_busy" || msg === "rate")
          setRetry({ file, options });
      }
    } finally {
      abort.current = null;
      wait(undefined);
    }
  }
  async function apply(action: "confirm" | "undo") {
    if (!batch || abort.current || !batch.review.token || (action === "confirm" && latest.current))
      return;
    const op = new AbortController();
    abort.current = op;
    wait(action);
    fail(undefined);
    try {
      const body =
        action === "undo"
          ? JSON.stringify({ token: batch.review.token })
          : upload(batch.file, batch.options, batch.review, skip);
      const res = await transfer<Result>(action, body, op.signal);
      if (!Number.isInteger(res.total_created)) throw Error();
      latest.current = res;
      setResult(res);
      freeze(false);
    } catch (e) {
      const msg = message(e, action === "confirm" ? "unknownResult" : "undoFailed");
      if (action === "confirm") freeze(msg === "unknownResult" || msg === "import_busy");
      fail(action === "undo" && msg === "review_changed" ? "undoFailed" : msg);
    } finally {
      abort.current = null;
      wait(undefined);
    }
  }
  const selected = batch ? selection(batch.review, skip) : [];
  const n = (v: number) => v.toLocaleString(lang);
  const refresh = (opts: Options) => {
    if (batch) void preview(batch.file, opts);
  };
  const downloadIssues = () => {
    if (batch) download(issues(batch.review, t, c.row), "linkup-review.csv");
  };
  const locked = busy || uncertain;
  const warning = mapping
    ? t.applyMapping
    : editing
      ? t.applyAlias
      : selected.filter((row) => row.protected).length > 50
        ? t.too_many_pins
        : "";
  return (
    <div className="transfer" ref={top} tabIndex={-1}>
      <ol className="st-steps" aria-label={t.steps}>
        {[t.stepFile, t.stepReview, t.stepDone].map((label, i) => (
          <li
            key={i}
            className={i < step ? "passed" : ""}
            aria-current={step === i ? "step" : undefined}
          >
            <span>{i < step ? <Check size={14} /> : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <div role="status" className="st-progress">
        {pending && (
          <>
            <LoaderCircle size={17} className="st-spin" />
            {pending === "preview" ? t.reading : pending === "confirm" ? t.process : c.busy}
            {pending === "preview" && (
              <button className="st-link" type="button" onClick={() => abort.current?.abort()}>
                {c.cancel}
              </button>
            )}
          </>
        )}
      </div>
      {error && (
        <div className="st-alert" tabIndex={-1} ref={feedback} role="alert">
          <TriangleAlert size={17} />
          <span>{error === "session" ? c.session : error === "rate" ? c.rate : t[error]}</span>
          {error === "session" && (
            <a className="st-link" href="/auth/login">
              {c.login}
            </a>
          )}
          {retry && (
            <button
              className="st-btn"
              type="button"
              onClick={() => preview(retry.file, retry.options)}
            >
              {c.retry}
            </button>
          )}
          {batch && !result && error === "review_changed" && (
            <button className="st-btn" onClick={() => refresh(batch.options)}>
              {t.reviewAgain}
            </button>
          )}
          {uncertain && (
            <button
              type="button"
              className="st-btn"
              disabled={busy}
              onClick={() => apply("confirm")}
            >
              {c.retry}
            </button>
          )}
        </div>
      )}
      {!batch ? (
        <UploadPanel lang={lang} busy={busy} open={(f) => preview(f, { folder })} />
      ) : result ? (
        <Receipt
          lang={lang}
          result={result}
          reset={reset}
          folder={folder}
          busy={busy}
          undo={() => apply("undo")}
          issues={batch.review.ready < batch.review.count ? downloadIssues : undefined}
        />
      ) : (
        <>
          <div className="file-bar">
            <span className="st-tile">
              <FileSpreadsheet size={21} />
            </span>
            <div>
              <strong>{batch.file.name}</strong>
              <button className="st-link" type="button" disabled={busy} onClick={reset}>
                {t.replace}
              </button>
            </div>
            {picker((f) => refresh({ ...batch.options, folder: f }), locked || mapping || editing)}
          </div>
          <Mapping
            key={batch.review.token || JSON.stringify(batch.options)}
            lang={lang}
            review={batch.review}
            options={batch.options}
            busy={locked || editing}
            refresh={refresh}
            dirty={mapDraft}
          />
          {batch.review.rows.length > 0 && (
            <>
              <ReviewTable
                lang={lang}
                review={batch.review}
                options={batch.options}
                skip={skip}
                setSkip={setSkip}
                refresh={refresh}
                busy={locked || mapping}
                dirty={editDraft}
              />
              <div className="st-confirm">
                <div>
                  {warning ? (
                    <span role="status">{warning}</span>
                  ) : (
                    <>
                      <span role="status">
                        <b>{n(selected.length)}</b> / {n(batch.review.count)} · {t.selected}
                      </span>
                      {batch.review.ready < batch.review.count && (
                        <button type="button" className="st-link" onClick={downloadIssues}>
                          <Download size={15} />
                          {t.issues}
                        </button>
                      )}
                    </>
                  )}
                </div>
                <button
                  type="button"
                  data-confirm
                  className="st-btn primary"
                  disabled={
                    locked || !!warning || !selected.length || error === "review_changed" || !!retry
                  }
                  onClick={() => apply("confirm")}
                >
                  {t.confirm}
                  <ArrowRight size={16} />
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Receipt({
  lang,
  result,
  reset,
  folder,
  busy,
  undo,
  issues,
}: {
  lang: Lang;
  result: Result;
  reset: () => void;
  folder: string;
  busy: boolean;
  undo: () => void;
  issues?: () => void;
}) {
  const t = words(lang),
    c = useText();
  const [time, setTime] = useState(() => Date.now());
  useEffect(() => {
    if (result.undone) return;
    const handle = window.setTimeout(
      () => setTime(Date.now()),
      Math.max(0, result.undo_until * 1000 - Date.now() + 20),
    );
    return () => clearTimeout(handle);
  }, [result]);
  const expired = time >= result.undo_until * 1000;
  const Icon = result.undone ? Undo2 : CircleCheck;
  return (
    <div className="st-panel receipt">
      <span className="st-tile">
        <Icon size={31} />
      </span>
      <h2 role="status">{result.undone ? t.undone : t.done}</h2>
      <div className="receipt-counts">
        <div>
          <b>{(result.undone ? result.removed : result.total_created)?.toLocaleString(lang)}</b>
          {result.undone ? t.removeCount : c.added}
        </div>
        <div>
          <b>{(result.undone ? result.kept : result.total_skipped)?.toLocaleString(lang)}</b>
          {result.undone ? t.keepCount : c.skipped}
        </div>
      </div>
      {issues && (
        <button className="st-link" onClick={issues}>
          <Download size={16} />
          {t.issues}
        </button>
      )}
      <div className="st-action-row">
        <a className="st-btn primary" href={folder ? "/?scope=" + encodeURIComponent(folder) : "/"}>
          {t.openFolder}
          <ArrowRight size={17} />
        </a>
        <button type="button" className="st-btn" disabled={busy} onClick={reset}>
          <RefreshCw size={15} />
          {t.newBatch}
        </button>
      </div>
      {!result.undone && (
        <div className="st-callout">
          <ShieldCheck size={18} />
          <div>
            {expired ? t.undoLate : t.undoInfo}
            {!expired && (
              <button type="button" className="st-link" disabled={busy} onClick={undo}>
                <Undo2 size={16} />
                {t.undo}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
