import { useState, useRef, type ReactNode } from "react";
import {
  Pencil,
  Plus,
  Trash2,
  ShieldCheck,
  FolderClosed,
  Check,
  Route,
  Split,
  Eye,
  EyeOff,
  ChevronDown,
  TriangleAlert,
  Settings2,
  RotateCcw,
  CalendarDays,
} from "lucide-react";
import { useEditor, focusField } from "./controller";
import { hostFor, protocol, useLibrary } from "../library/model";
import {
  ruleKeys,
  priorityNote,
  prettyRule,
  nowSeconds,
  isVariant,
  isRule,
  localeKey,
  variantCode,
  variantLabel,
  percentText,
  percent,
  type Rule,
  type Panel,
} from "./draft";
import type { Variant } from "../model";
import { languages } from "./i18n";
import { format, num, day } from "./i18n";
import {
  CaseMark,
  LocaleEntry,
  CopyButton,
  QR,
  Destination,
  IconAction,
  Toggle,
  SelectFrame,
  OutcomeIcon,
} from "./common";

function Title() {
  const { t, d, change, saved } = useEditor();
  const [editing, edit] = useState(false);
  const oldTitle = useRef(d.title);
  const name = d.title || d.slug;
  if (editing || !saved)
    return (
      <div className="name-edit">
        <input
          aria-label={t.title}
          autoComplete="off"
          autoFocus={editing}
          onFocus={(e) => {
            oldTitle.current = d.title;
            e.target.select();
          }}
          value={d.title}
          placeholder={t.titleHint}
          onChange={(e) => change({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") change({ title: oldTitle.current });
              e.currentTarget.blur();
            }
          }}
          onBlur={() => edit(false)}
        />
        {editing && (
          <IconAction label={t.confirm} onClick={() => edit(false)}>
            <Check size={16} />
          </IconAction>
        )}
      </div>
    );
  return (
    <button
      type="button"
      className="name-btn"
      title={t.editTitle}
      aria-label={t.editTitle + " · " + name}
      onClick={() => edit(true)}
    >
      <span>{name}</span>
      <Pencil size={15} />
    </button>
  );
}
function Basics() {
  const { t, d, saved, errors, change, lang, item, domains, domainError, legacy, refreshDomains } =
    useEditor();
  const host = hostFor(d.domain);
  return (
    <section className="surface basics" aria-label={t.details}>
      <div className="edit-identity">
        <CaseMark d={d} />
        <div className="title-stack">
          <Title />
          <div className="short-line" title={saved ? t.addressFixed : t.preview}>
            <span className="sr">{t.short}</span>
            <span className="short-address">
              {d.slug ? (
                <>
                  {host}/<strong>{d.slug}</strong>
                </>
              ) : (
                t.generated
              )}
            </span>
            {item && <CopyButton text={protocol(item)} label={t.copy} />}
          </div>
        </div>
        <QR />
      </div>
      <div className="basic-fields">
        <Destination code="main" label={t.dest} placeholder={t.newHint} />
        {!saved && (
          <>
            {domains.length > 0 && (
              <label className="domain">
                <span className="label">{legacy.domain}</span>
                <SelectFrame>
                  <select value={d.domain} onChange={(e) => change({ domain: e.target.value })}>
                    <option value="">{hostFor("")}</option>
                    {domains.map((opt) => (
                      <option key={opt.id} value={opt.domain}>
                        {opt.domain}
                      </option>
                    ))}
                  </select>
                </SelectFrame>
              </label>
            )}
            {domainError && (
              <p className="error-text" role="alert">
                {legacy[domainError]}{" "}
                <button type="button" className="text-btn" onClick={refreshDomains}>
                  {t.retry}
                </button>
              </p>
            )}
            <label className="alias">
              <span className="label">{t.alias}</span>
              <span className={"input-shell" + (errors.slug ? " error" : "")}>
                <span className="prefix">{host}/</span>
                <input
                  aria-label={t.alias}
                  aria-describedby={errors.slug ? "slug-help" : undefined}
                  data-fix="slug"
                  value={d.slug}
                  maxLength={64}
                  onChange={(e) => change({ slug: e.target.value })}
                  spellCheck="false"
                  autoCapitalize="none"
                  autoComplete="off"
                  placeholder={t.auto}
                  aria-invalid={!!errors.slug}
                />
              </span>
              {errors.slug && (
                <span id="slug-help" className="error-text">
                  {t[errors.slug]}
                </span>
              )}
            </label>
          </>
        )}
        {saved && d.targets.main.length > 0 && (
          <span className="sr">
            {t.used} {num(d.clicks, lang)}
          </span>
        )}
      </div>
    </section>
  );
}
function Fold({
  type,
  icon,
  summary,
  children,
}: {
  type: Panel;
  icon: ReactNode;
  summary: string;
  children: ReactNode;
}) {
  const { t, expand, panel, errors } = useEditor();
  const open = panel === type;
  const problem =
    type === "rules"
      ? Object.keys(errors).some(isRule)
      : type === "ab"
        ? !!(Object.keys(errors).some(isVariant) || errors.names || errors.weights)
        : type === "access"
          ? !!(errors.pin || errors.limit)
          : false;
  return (
    <section className={"fold fold-" + type + (open ? " expanded" : "")}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={"area-" + type}
          id={"button-" + type}
          onClick={() => expand(open ? null : type)}
          className="fold-btn"
        >
          <span className="fold-icon">{icon}</span>
          <span className="fold-title">{t[type]}</span>
          {problem ? (
            <TriangleAlert size={17} className="warn-icon" aria-label={t.badLink} />
          ) : (
            <span className="fold-summary">{summary}</span>
          )}
          <ChevronDown size={17} className="chevron" />
        </button>
      </h2>
      <div
        id={"area-" + type}
        aria-labelledby={"button-" + type}
        hidden={!open}
        className="fold-area"
      >
        {open && children}
      </div>
    </section>
  );
}
function Rules() {
  const { t, d, change, lang } = useEditor();
  const current = ruleKeys(d);
  const kinds: Rule[] = ["ios", "android", ...languages.map(localeKey)];
  const free = kinds.filter((k) => !current.includes(k));
  const [extra, enter] = useState(false);
  function add(k: Rule) {
    if (current.includes(k)) return;
    enter(false);
    change({ targets: { ...d.targets, [k]: "" } });
    focusField(k);
  }
  function remove(k: Rule) {
    const targets = { ...d.targets };
    delete targets[k];
    change({ targets });
    requestAnimationFrame(() =>
      document.getElementById("add-routing")?.focus({ preventScroll: true }),
    );
  }
  return (
    <>
      {current.length === 0 ? <p className="hint">{t.noRulesNote}</p> : null}
      {current.map((k) => (
        <div className="rule-line" key={k}>
          <span className="rule-label">
            <OutcomeIcon code={k} size={17} />
            {prettyRule(k, t, lang)}
          </span>
          <Destination code={k} label={t.dest + " · " + prettyRule(k, t, lang)} hideLabel />
          <IconAction
            label={t.remove + " · " + prettyRule(k, t, lang)}
            className="remove"
            onClick={() => remove(k)}
          >
            <Trash2 size={16} />
          </IconAction>
        </div>
      ))}
      {extra ? (
        <LocaleEntry
          onCancel={() => enter(false)}
          onAccept={(tag) => {
            const key = localeKey(tag);
            if (current.includes(key)) return false;
            add(key);
            return true;
          }}
        />
      ) : (
        <div className="add-line">
          <label className="text-btn rule-picker" title={t.chooseRule}>
            <Plus size={16} />
            {t.addRule}
            <select
              id="add-routing"
              value=""
              aria-label={t.addRule}
              onChange={(e) =>
                e.target.value === "other" ? enter(true) : add(e.target.value as Rule)
              }
            >
              <option value="" disabled>
                {t.chooseRule}
              </option>
              {free.map((k) => (
                <option key={k} value={k}>
                  {prettyRule(k, t, lang)}
                </option>
              ))}
              <option value="other">{t.customLang}…</option>
            </select>
          </label>
        </div>
      )}
    </>
  );
}
function localDate(s: number) {
  const d = new Date(s * 1000);
  return new Date(d.getTime() - 60000 * d.getTimezoneOffset()).toISOString().slice(0, 16);
}
function Access() {
  const { t, d, change, lang, errors, saved, link, past, tooLow, labels, legacy, submitted } =
    useEditor();
  const [reveal, setReveal] = useState(false);
  const [custom, setCustom] = useState(false);
  const duration = custom ? null : !d.until ? 0 : d.hours || null;
  const cap = Number(d.limit);
  const capError = !!errors.limit || tooLow;
  const pinError = !!errors.pin && (submitted || !!d.pin);
  return (
    <div className="stack">
      {saved && (
        <Toggle
          label={t.enabled}
          value={!d.paused}
          onChange={(value) => change({ paused: !value })}
        />
      )}
      <Toggle
        label={t.protect}
        value={d.protected}
        onChange={(v) => change({ protected: v, pin: "" })}
      />
      {d.protected && (
        <div>
          <label className="label" htmlFor="test-pin">
            {link?.has_pin ? t.newPin : "PIN"}
          </label>
          <span className={"input-shell" + (pinError ? " error" : "")}>
            <input
              id="test-pin"
              data-fix="pin"
              aria-describedby="pin-help"
              type={reveal ? "text" : "password"}
              autoComplete="new-password"
              maxLength={72}
              value={d.pin}
              onChange={(e) => change({ pin: e.target.value })}
              aria-invalid={pinError}
            />
            <IconAction label={reveal ? t.hide : t.reveal} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOff size={17} /> : <Eye size={17} />}
            </IconAction>
          </span>
          <span id="pin-help" className={pinError ? "error-text" : "pin-helper hint"}>
            {pinError ? t.invalidPin : link?.has_pin ? t.savedPin : t.pinDraft}
          </span>
        </div>
      )}
      {!d.protected && link?.has_pin && <p className="warning">{t.removePinNote}</p>}
      <fieldset>
        <legend className="label">{t.expiry}</legend>
        <div className="dates">
          {(
            [
              [0, t.never],
              [1, "1 h"],
              [24, t.day],
              [168, t.week],
              [720, t.month],
            ] as const
          ).map(([n, label]) => (
            <button
              type="button"
              key={n}
              aria-pressed={duration === n}
              onClick={() => {
                setCustom(false);
                change({ until: n ? nowSeconds() + n * 3600 : 0, hours: n });
              }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            aria-label={t.custom}
            title={t.custom}
            aria-pressed={duration === null}
            onClick={() => {
              setCustom(true);
              requestAnimationFrame(() => document.getElementById("until")?.focus());
            }}
          >
            <CalendarDays size={16} />
          </button>
        </div>
        {(custom || d.until > 0) && (
          <input
            className="edit-field date-field"
            id="until"
            data-fix="until"
            aria-invalid={past}
            type="datetime-local"
            aria-label={t.custom}
            value={d.until ? localDate(d.until) : ""}
            onChange={(e) => {
              setCustom(true);
              const stamp = new Date(e.target.value).getTime();
              change({ hours: 0, until: stamp > 0 ? Math.floor(stamp / 1000) : 0 });
            }}
          />
        )}
        {past && <p className="error-text">{legacy.badDate}</p>}
      </fieldset>
      <div className="limit-row">
        <label>
          <span className="label">{t.limit}</span>
          <input
            className="edit-field"
            aria-describedby={capError ? "limit-help" : undefined}
            data-fix="limit"
            type="text"
            maxLength={16}
            inputMode="numeric"
            aria-invalid={capError}
            placeholder={t.unlimited}
            value={d.limit}
            onChange={(e) => change({ limit: e.target.value })}
          />
          {capError && (
            <span id="limit-help" className="error-text">
              {tooLow ? labels.badLimit : t.limitError}
            </span>
          )}
        </label>
        <div className="amount">
          <span>
            {t.used} <b>{num(d.clicks, lang)}</b>
          </span>
          {cap > 0 && (
            <>
              <progress max={cap} value={Math.min(d.clicks, cap)} aria-label={t.used} />
              <span>
                {t.available} <b>{num(Math.max(cap - d.clicks, 0), lang)}</b>
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Experiment() {
  const { t, d, change, errors, lang, removed, latest } = useEditor();
  const rows = d.variants;
  const share = rows.length === 2 ? percent(d, 0) : 0;
  const split = (n: number) =>
    change({ variants: rows.map((v, i) => ({ ...v, weight: i === 0 ? n : 100 - n })) });
  function enable(ab: boolean) {
    change({
      ab,
      variants:
        !ab || rows.length
          ? rows
          : [
              { name: "A", target_url: d.targets.main, weight: 50, click_count: 0 },
              { name: "B", target_url: "", weight: 50, click_count: 0 },
            ],
    });
  }
  function add() {
    let i = rows.length;
    while (rows.some((v) => v.name.trim() === variantLabel(i))) i++;
    change({
      variants: [
        ...rows,
        {
          name: variantLabel(i),
          weight: Math.max(1, Math.round(rows.reduce((sum, a) => sum + a.weight, 0) / rows.length)),
          target_url: "",
          click_count: 0,
        },
      ],
    });
    focusField(variantCode(rows.length));
  }
  const counts = new Map(latest?.ab_variants?.map((v) => [v.name, v.click_count]));
  return (
    <div className="stack">
      <Toggle label={t.enableAB} value={d.ab} onChange={enable} />
      {d.ab && (
        <>
          {rows.length === 2 && (
            <label className="weights">
              <span>
                <b>A · {percentText(d, 0, lang)}</b>
                <span>{t.weight}</span>
                <b>B · {percentText(d, 1, lang)}</b>
              </span>
              <input
                type="range"
                min="1"
                max="99"
                step="1"
                value={Math.round(share)}
                aria-label={t.weight}
                aria-valuetext={"A " + percentText(d, 0, lang) + ", B " + percentText(d, 1, lang)}
                onChange={(e) => split(+e.target.value)}
                style={{
                  backgroundImage: `linear-gradient(to right,var(--accent) ${share}%,var(--violet) ${share}%)`,
                }}
              />
            </label>
          )}
          {rows.map((a, i) => {
            const code = variantCode(i),
              name = variantLabel(i);
            const edit = (p: Partial<Variant>) =>
              change({ variants: rows.map((b, n) => (n === i ? { ...b, ...p } : b)) });
            return (
              <div className="var-row" key={code}>
                <div className="var-name">
                  <OutcomeIcon code={code} />
                  <input
                    autoComplete="off"
                    aria-label={t.variantName + " " + name}
                    className="inline-field"
                    aria-invalid={!!errors.names}
                    data-fix="names"
                    value={a.name}
                    onChange={(e) => edit({ name: e.target.value })}
                  />
                  <span>
                    {num(counts.get(a.name.trim()) || 0, lang)} {t.clicks}
                  </span>
                  {rows.length > 1 && (
                    <IconAction
                      label={t.remove + " · " + t.variant + " " + name}
                      className="remove"
                      onClick={() => change({ variants: rows.filter((_, j) => j !== i) })}
                    >
                      <Trash2 size={16} />
                    </IconAction>
                  )}
                </div>
                <Destination
                  code={code}
                  label={t.dest + " · " + t.variant + " " + name}
                  hideLabel
                />
                {(rows.length !== 2 || errors.weights) && (
                  <label className="weight-row">
                    <span>{t.weightOne}</span>
                    <input
                      type="number"
                      aria-label={t.weightOne + " " + name}
                      min="1"
                      max={Number.MAX_SAFE_INTEGER}
                      step="1"
                      data-fix="weights"
                      className="edit-field"
                      aria-invalid={!!errors.weights}
                      value={a.weight || ""}
                      onChange={(e) => edit({ weight: Number(e.target.value) })}
                    />
                    <b>{percentText(d, i, lang)}</b>
                  </label>
                )}
              </div>
            );
          })}
          {errors.names && <p className="error-text">{t.badVariant}</p>}
          {errors.weights && <p className="error-text">{t.badWeight}</p>}
          <button type="button" className="text-btn add-variant" onClick={add}>
            <Plus size={16} />
            {t.addVariant}
          </button>
          <p className="hint">{t.abNote}</p>
        </>
      )}
      {removed.length > 0 && (
        <div className="warning">
          <TriangleAlert size={16} />
          <span>
            {t.loseVariant} <b>{removed.map((a) => a.name).join(", ")}</b>
          </span>
        </div>
      )}
      {!!latest?.variant_history?.length && (
        <details className="history">
          <summary>{t.archived}</summary>
          {latest.variant_history.map((v) => (
            <p key={v.name}>
              {v.name}
              <b>
                {num(v.click_count, lang)} {t.clicks}
              </b>
            </p>
          ))}
          <small>{t.archivedNote}</small>
        </details>
      )}
    </div>
  );
}
function Settings() {
  const { t, d, change } = useEditor();
  const {
    v: { folders },
  } = useLibrary();
  return (
    <div className="stack">
      <div className="options-grid">
        <label>
          <span className="label">{t.folder}</span>
          <SelectFrame icon={<FolderClosed size={16} />}>
            <select value={d.folder} onChange={(e) => change({ folder: e.target.value })}>
              {folders.map((k) => (
                <option value={k.id} key={k.id}>
                  {k.id ? k.name : t.noFolder}
                </option>
              ))}
            </select>
          </SelectFrame>
        </label>
        <label>
          <span className="label">{t.redirect}</span>
          <SelectFrame>
            <select
              value={d.redirect}
              onChange={(e) => change({ redirect: e.target.value === "301" ? 301 : 302 })}
            >
              <option value="302">302 · {t.temporary}</option>
              <option value="301">301 · {t.permanent}</option>
            </select>
          </SelectFrame>
        </label>
      </div>
      {d.redirect === 301 && (
        <div className="warning">
          <TriangleAlert size={16} />
          <span>{t.permanentHint}</span>
        </div>
      )}
      <label>
        <span className="label">{t.tags}</span>
        <input
          className="edit-field"

          value={d.tags}
          placeholder={t.tagsHint}
          onChange={(e) => change({ tags: e.target.value })}
        />
      </label>
    </div>
  );
}
export function Fields() {
  const { d, t, lang, dirtyNow, dialog, decision } = useEditor();
  const { v } = useLibrary();
  const n = ruleKeys(d).length;
  const notice = priorityNote(d, t);
  const access = d.paused
    ? t.paused
    : decision?.state === "expired" || decision?.state === "spent"
      ? t[decision.state]
      : d.protected
        ? "PIN"
        : d.limit
          ? num(Number(d.limit), lang) + " " + t.clicks
          : d.until
            ? format(t.validUntil, { day: day(d.until, lang) })
            : t.public;
  return (
    <div className="edit-pane" id="editor">
      <Basics />
      {notice && (
        <div className="warning mobile-conflict">
          <TriangleAlert size={16} />
          <p>{notice}</p>
        </div>
      )}
      <div className="surface fold-group">
        <Fold
          type="rules"
          icon={<Route size={18} />}
          summary={n === 0 ? t.noRules : n === 1 ? t.ruleOne : format(t.ruleMany, { n })}
        >
          <Rules />
        </Fold>
        <Fold type="access" icon={<ShieldCheck size={19} />} summary={access}>
          <Access />
        </Fold>
        <Fold
          type="ab"
          icon={<Split size={18} />}
          summary={
            d.ab
              ? d.variants.length === 2
                ? percentText(d, 0, lang) + " / " + percentText(d, 1, lang)
                : d.variants.length + " × " + t.variant
              : t.off
          }
        >
          <Experiment />
        </Fold>
        <Fold
          type="preferences"
          icon={<Settings2 size={19} />}
          summary={
            d.folder ? v.folders.find((a) => a.id === d.folder)?.name || t.noFolder : t.noFolder
          }
        >
          <Settings />
        </Fold>
      </div>
      {dirtyNow && (
        <button type="button" className="text-btn soft revert" onClick={() => dialog("revert")}>
          <RotateCcw size={15} />
          {t.revert}
        </button>
      )}
    </div>
  );
}
