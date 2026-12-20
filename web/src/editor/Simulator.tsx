import { useState, type CSSProperties } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  Globe2,
  LockKeyhole,
  MousePointer2,
  Pause,
  Radio,
  RefreshCw,
  RotateCcw,
  Shuffle,
  TriangleAlert,
  Waypoints,
} from "lucide-react";
import { format, languages, num } from "./i18n";
import {
  isVariant,
  variantCode,
  variantIndex,
  variantLabel,
  languageName,
  percentText,
  prettyRule,
  ruleKeys,
  priorityNote,
  nowSeconds,
  type Outcome,
  type Device,
  type Status,
} from "./draft";
import { useEditor } from "./controller";
import { LocaleEntry, CopyButton, OutcomeIcon, SelectFrame } from "./common";
import { LinkArt } from "./LinkArt";
type Branch = Outcome | "locked" | "expired" | "spent" | "paused";

function VisitorSettings() {
  const { t, visitor, visit, d, lang } = useEditor();
  const [custom, enter] = useState(false);
  const choices = [
    ...new Set([
      ...languages,
      ...ruleKeys(d)
        .filter((k) => k.startsWith("lang-"))
        .map((k) => k.slice(5)),
      visitor.language,
      "",
    ]),
  ];
  const deviceNames = { desktop: t.computer, ios: "iOS", android: "Android" };
  return (
    <>
      <div className="inputs">
        <div className="device-buttons" role="group" aria-label={t.visitor}>
          {(["desktop", "ios", "android"] as Device[]).map((k) => (
            <button
              type="button"
              data-device={k}
              aria-pressed={visitor.device === k}
              onClick={() => visit({ device: k })}
              key={k}
            >
              <OutcomeIcon code={k} size={16} />
              {deviceNames[k]}
            </button>
          ))}
        </div>
        <SelectFrame icon={<Globe2 size={16} />}>
          <select
            aria-label={t.language}
            value={visitor.language}
            onChange={(e) =>
              e.target.value === "__custom" ? enter(true) : visit({ language: e.target.value })
            }
          >
            {choices.map((k) => (
              <option key={k} value={k}>
                {languageName(k, t, lang)}
              </option>
            ))}
            <option value="__custom">{t.customLang}…</option>
          </select>
        </SelectFrame>
      </div>
      {custom && (
        <LocaleEntry
          visitor
          onCancel={() => enter(false)}
          onAccept={(language) => {
            visit({ language });
            enter(false);
            return true;
          }}
        />
      )}
    </>
  );
}
function ScenarioControls() {
  const { d, t, visitor, lang, decision, previous, pending } = useEditor();
  const state = (pending ? previous : decision)?.state;
  const unavailable = state === "expired" || state === "spent" || state === "paused";
  if (unavailable || d.protected)
    return (
      <div className="visit-meta">
        <span>
          {t.used} <strong>{num(d.clicks, lang)}</strong>
        </span>
        {d.limit && (
          <span>
            {t.available} <strong>{num(Math.max(Number(d.limit) - d.clicks, 0), lang)}</strong>
          </span>
        )}
      </div>
    );
  if (d.ab)
    return (
      <div className="ab-guide">
        <p className="hint">{t.fixedVariant}</p>
        <div className="pick-mode">
          <span>{visitor.pick ? t.testMode : t.sampleMode}</span>
          <b>
            {visitor.pick
              ? t.variant + " " + variantLabel(variantIndex(visitor.pick))
              : format(t.testCounter, { n: num(Math.max(1, visitor.turn), lang) })}
          </b>
        </div>
      </div>
    );
  return ruleKeys(d).length ? <VisitorSettings /> : null;
}
function RouteBoard({ state, winner }: { state: Status; winner: Outcome | "" }) {
  const { t, d, visit, lang } = useEditor();
  const unavailable = state === "expired" || state === "spent" || state === "paused";
  const locked = state === "locked";
  const variant = d.ab && !d.protected;
  const keys: Branch[] =
    unavailable || locked
      ? [state as Branch]
      : variant
        ? d.variants.map((_, i) => variantCode(i))
        : d.protected
          ? ["main"]
          : [...ruleKeys(d), "main"];
  const active = unavailable || locked ? state : winner;
  const tier = keys.length > 4 ? 46 : 52;
  const height = Math.max(162, keys.length * tier + 24);
  const mid = height / 2;
  const action = (k: Branch) => {
    if (k === "ios" || k === "android") visit({ device: k });
    else if (isVariant(k)) visit({ pick: k });
    else if (k === "main") visit({ device: "desktop", language: "" });
    else if (k.startsWith("lang-")) visit({ device: "desktop", language: k.slice(5) });
  };
  function label(k: Branch) {
    if (k === "main") return t.primary;
    if (k === "locked") return "PIN";
    if (k === "expired" || k === "spent" || k === "paused") return t[k];
    if (isVariant(k)) return percentText(d, variantIndex(k), lang);
    return prettyRule(k, t, lang);
  }
  function path(i: number) {
    const y = mid + (i - (keys.length - 1) / 2) * tier;
    return "M70 " + mid + " H190 C257 " + mid + " 219 " + y + " 292 " + y + " H316";
  }
  const Symbol = unavailable
    ? state === "paused"
      ? Pause
      : Clock3
    : locked || d.protected
      ? LockKeyhole
      : variant
        ? Shuffle
        : keys.length === 1
          ? ArrowRight
          : Waypoints;
  return (
    <div
      className={
        "route-board" +
        (unavailable
          ? " unavailable"
          : locked
            ? " waiting"
            : isVariant(active) && variantIndex(active) % 2 === 1
              ? " split-b"
              : "")
      }
      style={{ "--graph-height": height + "px", "--tier": tier + "px" } as CSSProperties}
      role="group"
      aria-label={t.routeLabel}
    >
      <div className="board-dots" />
      <svg
        className="lines"
        aria-hidden="true"
        preserveAspectRatio="none"
        viewBox={"0 0 500 " + height}
      >
        {keys.map((k, i) => (
          <path key={k} className="wire" d={path(i)} vectorEffect="non-scaling-stroke" />
        ))}
        {keys.map(
          (k, i) =>
            active === k && (
              <g key={k}>
                <path className="lit shadow-wire" d={path(i)} />
                <path className="lit" vectorEffect="non-scaling-stroke" d={path(i)} />
                {!unavailable && <path className="lit moving" d={path(i)} pathLength={100} />}
              </g>
            ),
        )}
      </svg>
      <div className="start-node">
        <LinkArt />
      </div>
      <div className="junction">
        <Symbol size={19} />
      </div>
      <div className="end-nodes" role="group" aria-label={variant ? t.switchPicker : t.routeLabel}>
        {keys.map((k) => {
          const on = active === k;
          const parts = (
            <>
              <OutcomeIcon code={k} size={16} /> <span>{label(k)}</span>
              {on && <Check size={15} className="edit-applied" />}
            </>
          );
          return (
            <div className="node-row" key={k}>
              {keys.length > 1 ? (
                <button
                  type="button"
                  aria-pressed={on}
                  data-target={k}
                  className="end"
                  onClick={() => action(k)}
                  title={t.pathHint}
                >
                  {variant && <span className="sr">{t.variant} </span>}
                  {parts}
                </button>
              ) : (
                <span className="end single" data-target={k}>
                  {parts}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Unlock() {
  const { visit, t, d, link } = useEditor();
  const [attempt, type] = useState("");
  const [failed, fail] = useState(false);
  if (link?.has_pin && !d.pin)
    return (
      <div className="unlock result-body">
        <h3>
          <LockKeyhole size={16} /> {t.locked}
        </h3>
        <p className="hint">{t.pinSavedExplanation}</p>
        <button
          type="button"
          className="btn secondary small"
          onClick={() => visit({ granted: true })}
        >
          {t.pinSavedAction}
          <ArrowRight size={15} />
        </button>
      </div>
    );
  return (
    <form
      className="unlock result-body"
      onSubmit={(e) => {
        e.preventDefault();
        if (d.pin.trim() && attempt === d.pin.trim()) {
          visit({ granted: true });
          type("");
          fail(false);
        } else fail(true);
      }}
    >
      <h3>
        <LockKeyhole size={16} />
        {t.locked}
      </h3>
      <div className="pin-check">
        <input
          className="edit-field"
          type="password"
          aria-invalid={failed}
          aria-label={t.enterPin}
          autoComplete="off"
          maxLength={72}
          value={attempt}
          onChange={(e) => {
            type(e.target.value);
            fail(false);
          }}
          placeholder={t.enterPin}
        />
        <button type="submit" className="btn primary">
          {t.unlock}
          <ArrowRight size={15} />
        </button>
      </div>
      {failed ? (
        <p role="alert" className="error-text">
          {t.pinWrong}
        </p>
      ) : null}
      <p className="hint">{t.pinDraft}</p>
    </form>
  );
}
function Reopen({ state }: { state: "paused" | "expired" | "spent" }) {
  const { change, d, t } = useEditor();
  const action = state === "paused" ? t.resume : state === "expired" ? t.extend : t.raise;
  return (
    <div className="result-body renew">
      <h3>
        {state === "paused" ? <Pause size={17} /> : <Clock3 size={17} />}
        {t.noAccess} · {t[state]}
      </h3>
      <p className="hint">
        {state === "paused" ? t.pausedNote : state === "expired" ? t.expiredNote : t.spentNote}
      </p>
      <button
        type="button"
        className="btn secondary small"
        onClick={() =>
          change(
            state === "expired"
              ? { until: nowSeconds() + 86400 * 7, hours: 168 }
              : state === "spent"
                ? { limit: String(d.clicks + 100) }
                : { paused: false },
          )
        }
      >
        <RotateCcw size={15} />
        {action}
      </button>
    </div>
  );
}

function Resolved({ winner }: { winner: Outcome }) {
  const { t, d, decision, visit, visitor, dialog, lang } = useEditor();
  const destination = decision?.clean[winner] ?? "";
  const explanation = d.protected
    ? d.pin
      ? t.pinOk
      : t.assumedPin
    : isVariant(winner)
      ? format(t.rates, {
          name: d.variants[variantIndex(winner)].name,
          pct: percentText(d, variantIndex(winner), lang),
        })
      : winner === "ios" || winner === "android"
        ? format(t.matchedDevice, { device: prettyRule(winner, t, lang) })
        : winner !== "main"
          ? t.matchedLang
          : ruleKeys(d).length
            ? t.fallback
            : t.direct;
  return (
    <div className="result-body">
      <div className="result-head">
        <h3>
          <span className="dot" />
          {t.final}
        </h3>
        <button
          className="trace-open"
          type="button"
          onClick={() => dialog("route")}
          title={t.outcome}
        >
          <span>{t.outcome}</span> {d.redirect}
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="resolved-line">
        <output id="final-url" data-winner={winner}>
          {destination}
        </output>
        <CopyButton text={destination} label={t.copyRoute} />
      </div>
      <p className="hint explanation" role="status">
        {explanation}
      </p>
      {d.protected ? (
        <button type="button" className="text-btn retest" onClick={() => visit({ granted: false })}>
          <LockKeyhole size={15} />
          {t.relock}
        </button>
      ) : d.ab ? (
        <button
          type="button"
          className="text-btn retest"
          onClick={() => visit({ pick: "", turn: visitor.turn + 1 })}
        >
          <Shuffle size={15} />
          {t.roll}
        </button>
      ) : null}
    </div>
  );
}
function EmptyResult() {
  const { t, fault, retry, fix, d, errors, submitted, saved } = useEditor();
  const first = Object.keys(errors)[0];
  const clean = !d.targets.main && !saved && !submitted;
  return (
    <div className="empty-result">
      <LinkArt />
      {fault ? (
        <>
          <p>{t.failed}</p>
          <button className="btn secondary small" onClick={retry}>
            <RefreshCw size={15} />
            {t.retry}
          </button>
        </>
      ) : (
        <>
          <p>{clean ? t.waiting : t.incomplete}</p>
          <button className="text-btn" onClick={() => fix(first ?? "main")}>
            {clean ? t.dest : t.edit}
            <ArrowRight size={15} />
          </button>
        </>
      )}
    </div>
  );
}

export function Simulator() {
  const { t, d, decision, pending, previous, fault, block } = useEditor();
  const current = pending ? previous : decision;
  const state = current?.state;
  const ready = !!current && !block && state !== "invalid";
  const hiddenRules = priorityNote(d, t);
  return (
    <div role="complementary" id="simulate" className="sim-pane" aria-label={t.simulator}>
      <section className="surface sim-card">
        <div className="sim-title">
          <h2>
            <Activity size={21} />
            {t.simulator}
          </h2>
          <span className={"live-badge" + (!ready ? " idle" : "")}>
            <span className="dot" />
            {fault ? t.off : !ready ? t.checking : t.live}
          </span>
        </div>
        <ScenarioControls />
        {hiddenRules && (
          <div className="warning">
            <TriangleAlert size={16} />
            <p>{hiddenRules}</p>
          </div>
        )}
        <div
          className="sim-work"
          aria-busy={pending}
          data-state={fault ? "offline" : !ready ? "invalid" : state}
        >
          {pending && !ready ? (
            <div className="empty-result resolving">
              <Radio size={22} />
              <span>{t.loading}</span>
            </div>
          ) : !ready || !state ? (
            <EmptyResult />
          ) : (
            <>
              <RouteBoard state={state} winner={current.winner} />
              {pending ? (
                <div className="result-body resolving">
                  <Radio size={22} />
                  <span>{t.loading}</span>
                </div>
              ) : state === "locked" ? (
                <Unlock />
              ) : state === "ok" && current.winner ? (
                <Resolved winner={current.winner} />
              ) : state === "expired" || state === "spent" || state === "paused" ? (
                <Reopen state={state} />
              ) : null}
            </>
          )}
        </div>
        <div className="sim-note">
          <MousePointer2 size={15} />
          <span>{t.localNote}</span>
        </div>
      </section>
    </div>
  );
}
