import { useDeferredValue, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Copy,
  FileWarning,
  LockKeyhole,
  Pencil,
  Search,
  Settings2,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import { useText } from "../ui";
import type { Lang } from "../i18n";
import { words } from "./i18n";
import {
  categories,
  fields,
  columnNames,
  messages,
  type Field,
  type Review,
  type Options,
  type Category,
} from "./csv";

type Props = {
  lang: Lang;
  review: Review;
  options: Options;
  busy: boolean;
  refresh: (options: Options) => void;
  dirty: (value: boolean) => void;
};
export function Mapping({ review, lang, options, busy, refresh, dirty }: Props) {
  const t = words(lang),
    c = useText();
  const [source, update] = useState(review.columns);
  const [repeats, setRepeats] = useState(!!options.keep_repeats);
  const required = review.columns.target_url === undefined;
  const detected = Object.values(review.columns).length;
  const caption = (field: Field) =>
    field === "pin" ? "PIN" : field === "title" ? c.title : t[fields[field] as keyof typeof t];
  const locked = (field: Field) => review.fixed?.includes(field);
  const changed = (draft: typeof source, keep: boolean) =>
    keep !== !!options.keep_repeats ||
    columnNames.some((key) => (draft[key] ?? -1) !== (review.columns[key] ?? -1));
  const isDirty = changed(source, repeats);
  function setSource(next: typeof source, keep: boolean) {
    update(next);
    setRepeats(keep);
    dirty(changed(next, keep));
  }
  function discard() {
    setSource(review.columns, !!options.keep_repeats);
    if (!required) toggle(false);
  }
  const mapped = columnNames
    .map((k) => source[k])
    .filter((i): i is number => i !== undefined && i >= 0);
  const invalid = new Set(mapped).size !== mapped.length;
  const [expanded, toggle] = useState(required);
  return (
    <div className="map-settings">
      <button
        className="st-link"
        type="button"
        aria-expanded={expanded}
        disabled={busy || isDirty}
        onClick={() => toggle(!expanded)}
      >
        <Settings2 size={16} />
        {t.columns} <span>{detected}</span>
        <ChevronDown size={15} />
      </button>
      {expanded && (
        <div className="mapping">
          {required && (
            <p className="st-alert">
              <TriangleAlert size={16} />
              {t.needUrl}
            </p>
          )}
          <div className="mapping-grid">
            {columnNames.map((key) => (
              <label key={key}>
                {caption(key)}
                <select
                  disabled={busy || locked(key)}
                  value={source[key] ?? -1}
                  onChange={(e) => setSource({ ...source, [key]: Number(e.target.value) }, repeats)}
                >
                  <option value={-1}>{t.ignore}</option>
                  {review.headers.map((h, i) => (
                    <option
                      key={i}
                      value={i}
                      disabled={Object.entries(review.columns).some(
                        ([name, v]) =>
                          v === i &&
                          name !== key &&
                          (!columnNames.includes(name as Field) || locked(name as Field)),
                      )}
                    >
                      {i + 1} · {h || "—"}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <p className="st-note">{t.fixed}</p>
          <label className="st-check">
            <input
              type="checkbox"
              disabled={busy}
              checked={repeats}
              onChange={(e) => setSource(source, e.target.checked)}
            />
            {t.keep}
          </label>
          {invalid && (
            <p className="st-alert" role="alert">
              {t.invalid_columns}
            </p>
          )}
          <div className="st-action-row">
            <button
              type="button"
              className="st-btn"
              disabled={busy || invalid || source.target_url == null || source.target_url < 0}
              onClick={() =>
                refresh({
                  ...options,
                  columns: Object.fromEntries(columnNames.map((key) => [key, source[key] ?? -1])),
                  keep_repeats: repeats,
                })
              }
            >
              {t.reviewAgain}
            </button>
            {isDirty && (
              <button className="st-link" type="button" disabled={busy} onClick={discard}>
                {c.cancel}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const PAGE = 20;
const glyphs = { ready: CircleCheck, duplicate: Copy, conflict: TriangleAlert, error: FileWarning };
export function ReviewTable({
  lang,
  review,
  skip,
  setSkip,
  options,
  busy,
  refresh,
  dirty,
}: Props & { skip: Set<number>; setSkip: (next: Set<number>) => void }) {
  const t = words(lang),
    c = useText();
  const [filter, filterBy] = useState<Category>("total");
  const [page, show] = useState(0);
  const [search, find] = useState("");
  const [edit, setEdit] = useState<{ number: number; value: string }>();
  function editRow(next: typeof edit) {
    setEdit(next);
    dirty(!!next);
  }
  const query = useDeferredValue(search.trim().toLowerCase());
  const counts = useMemo(() => {
    const by = { total: review.count, ready: 0, error: 0, conflict: 0, duplicate: 0 };
    for (const row of review.rows) by[row.category]++;
    return by;
  }, [review]);
  const matching = useMemo(
    () =>
      review.rows.filter(
        (r) =>
          (filter === "total" || r.category === filter) &&
          (!query || [r.slug, r.url, r.title].some((v) => v.toLowerCase().includes(query))),
      ),
    [review, filter, query],
  );
  const last = Math.max(0, Math.ceil(matching.length / PAGE) - 1);
  const index = Math.min(last, page);
  const visible = matching.slice(index * PAGE, index * PAGE + PAGE);
  const n = (v: number) => v.toLocaleString(lang);
  const selected = review.rows.reduce(
    (v, r) => v + Number(r.category === "ready" && !skip.has(r.number)),
    0,
  );
  function apply() {
    if (edit) {
      refresh({ ...options, aliases: { ...options.aliases, [edit.number]: edit.value.trim() } });
      editRow(undefined);
    }
  }
  function toggleRow(num: number) {
    const next = new Set(skip);
    if (next.has(num)) next.delete(num);
    else next.add(num);
    setSkip(next);
  }
  return (
    <div className="review-table">
      <div className="st-filter" role="group" aria-label={t.filter}>
        {categories.map((key) => (
          <button
            type="button"
            key={key}
            data-filter={key}
            aria-pressed={key === filter}
            disabled={!!edit}
            onClick={() => {
              filterBy(key);
              show(0);
              editRow(undefined);
            }}
          >
            {t[key]}
            <span>{n(counts[key])}</span>
          </button>
        ))}
      </div>
      <div className="review-controls">
        <label className="st-check">
          <input
            type="checkbox"
            checked={review.ready > 0 && selected === review.ready}
            ref={(el) => {
              if (el) el.indeterminate = selected > 0 && selected < review.ready;
            }}
            disabled={busy || !review.ready}
            onChange={(e) =>
              setSkip(
                new Set(
                  e.target.checked
                    ? []
                    : review.rows.filter((r) => r.category === "ready").map((r) => r.number),
                ),
              )
            }
          />
          {t.pickAll}
        </label>
        <div className="st-search">
          <Search size={16} />
          <input
            type="search"
            disabled={!!edit}
            value={search}
            aria-label={t.find}
            placeholder={t.find}
            onChange={(e) => {
              find(e.target.value);
              show(0);
            }}
          />
        </div>
      </div>
      <div className="st-sheet">
        <div className="sheet-head">
          <span>{c.row}</span>
          <span>{t.target}</span>
          <span>{t.slug}</span>
          <span>{t.reason}</span>
        </div>
        {visible.length === 0 && (
          <p className="st-no-match" role="status">
            {c.noResults}
          </p>
        )}
        {visible.map((row) => {
          const State = glyphs[row.category],
            editing = edit?.number === row.number;
          const state = row.reason ? t[messages[row.reason] ?? "invalid_csv"] : t.readyOne;
          const canEdit =
            ["alias", "taken", "repeatedAlias"].includes(row.reason ?? "") ||
            row.category === "ready";
          return (
            <div className="sheet-row" key={row.number} data-category={row.category}>
              <div className="cell-number">
                {row.category === "ready" ? (
                  <input
                    type="checkbox"
                    disabled={busy}
                    aria-label={c.row + " " + row.number}
                    checked={!skip.has(row.number)}
                    onChange={() => toggleRow(row.number)}
                  />
                ) : (
                  <i />
                )}
                <span>{row.number}</span>
              </div>
              <div className="cell-target">
                {row.title && <b title={row.title}>{row.title}</b>}
                <bdi title={row.url} dir="ltr">
                  {row.url || "—"}
                </bdi>
                <div className="cell-meta">
                  {row.removed ? (
                    <span>
                      <ShieldCheck size={13} />
                      {t.cleaned}
                    </span>
                  ) : null}
                  {row.protected && (
                    <span>
                      <LockKeyhole size={12} />
                      PIN
                    </span>
                  )}
                  {row.paused && <span>{c.paused}</span>}
                  {row.remaining != null && (
                    <span>
                      {t.available} · {n(row.remaining)}
                    </span>
                  )}
                  {row.expires && (
                    <span>
                      {t.expiry} · {new Date(row.expires * 1000).toLocaleDateString(lang)}
                    </span>
                  )}
                  {row.routes && <span>{c.rules}</span>}
                </div>
              </div>
              <div className="cell-alias">
                {editing ? (
                  <div>
                    <input
                      name="alias"
                      aria-label={t.editAlias}
                      type="text"
                      autoFocus
                      autoCapitalize="none"
                      spellCheck="false"
                      maxLength={64}
                      disabled={busy}
                      placeholder={t.automatic}
                      value={edit.value}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") apply();
                        if (e.key === "Escape") editRow(undefined);
                      }}
                      onChange={(e) => editRow({ ...edit, value: e.target.value })}
                    />
                    <button
                      type="button"
                      title={c.save}
                      aria-label={c.save}
                      disabled={busy}
                      onClick={apply}
                    >
                      <Check size={16} />
                    </button>
                    <button
                      type="button"
                      title={c.cancel}
                      aria-label={c.cancel}
                      onClick={() => editRow(undefined)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <>
                    <code title={row.slug}>{row.slug ? "/" + row.slug : t.automatic}</code>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={busy || !!edit}
                        title={t.editAlias}
                        aria-label={t.editAlias + " · " + row.number}
                        onClick={() => editRow({ number: row.number, value: row.slug })}
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                  </>
                )}
              </div>
              <span className="cell-state">
                <State size={15} />
                {state}
              </span>
            </div>
          );
        })}
      </div>
      {last > 0 && (
        <div className="st-pages">
          <button
            className="st-btn"
            disabled={!!edit || !index}
            aria-label={t.prev}
            onClick={() => show(index - 1)}
          >
            <ChevronLeft size={18} />
          </button>
          <span aria-live="polite">
            {index + 1} / {last + 1}
          </span>
          <button
            className="st-btn"
            disabled={!!edit || index === last}
            aria-label={t.next}
            onClick={() => show(index + 1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
