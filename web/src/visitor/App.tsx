import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarX2,
  Check,
  ChevronLeft,
  Eye,
  EyeOff,
  Gauge,
  Link2,
  Link2Off,
  LockKeyhole,
  Pause,
  QrCode,
  RefreshCw,
  Route,
  ShieldCheck,
  Unlink,
} from "lucide-react";
import { cfg, main, Locale, Copy, useText } from "../ui";
import { useNavigationMode, useShell } from "../shell";
import { previewForgeURL } from "../library/qr";
import { words } from "./i18n";

const marks = {
  preview: Link2,
  pin: LockKeyhole,
  expired: CalendarX2,
  paused: Pause,
  spent: Gauge,
  missing: Link2Off,
  down: Unlink,
};
type State = keyof typeof marks;
type Words = ReturnType<typeof words>;
function state(): State {
  if (cfg.screen === "preview" || cfg.screen === "pin") return cfg.screen;
  if (cfg.code === "410") {
    if (cfg.state === "spent" || cfg.state === "paused") return cfg.state;
    return "expired";
  }
  return cfg.code === "404" ? "missing" : "down";
}
function Beacon({ kind }: { kind: State }) {
  const Mark = marks[kind];
  return (
    <div className="visit-art" aria-hidden="true">
      <svg viewBox="0 0 480 124" fill="none" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="path-ink">
            <stop stopColor="currentColor" stopOpacity="0" />
            <stop offset=".4" stopColor="currentColor" />
            <stop offset=".6" stopColor="currentColor" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
          <path
            id="beacon-top"
            d="M0 38H122Q128 38 134 44L148 58Q154 64 161 64H319Q326 64 332 58L346 44Q352 38 358 38H480"
          />
          <path id="beacon-mid" d="M0 71H480" />
        </defs>
        <g stroke="url(#path-ink)" opacity=".43">
          <use href="#beacon-top" />
          <use href="#beacon-top" transform="translate(0 142) scale(1 -1)" />
          <use href="#beacon-mid" />
        </g>
        <g
          className="visit-wave"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="20 660"
        >
          <use href="#beacon-top" />
          <use href="#beacon-mid" transform="translate(480 0) scale(-1 1)" />
        </g>
        <g fill="currentColor">
          <circle cx="148" cy="71" r="2" />
          <circle cx="332" cy="71" r="2" />
          <circle opacity=".6" cx="117" cy="38" r="2" />
          <circle opacity=".6" cx="363" cy="104" r="2" />
        </g>
        <circle
          cx="240"
          cy="71"
          r="46"
          fill="var(--visit-panel)"
          stroke="currentColor"
          strokeOpacity=".25"
        />
        <circle
          cx="240"
          cy="71"
          r="40"
          fill="currentColor"
          fillOpacity=".08"
          stroke="currentColor"
          strokeOpacity=".45"
        />
      </svg>
      <span>
        <Mark size={34} strokeWidth={1.8} />
      </span>
    </div>
  );
}

function PIN({ t, lang }: { t: Words; lang: string }) {
  const c = useText();
  const [visible, reveal] = useState(false),
    [busy, sending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController | null>(null);
  const [feedback, report] = useState<"wrong" | "locked" | "offline" | undefined>(
    cfg.retry ? "locked" : cfg.error ? "wrong" : undefined,
  );
  const [until, delay] = useState(() => Date.now() + Number(cfg.retry || 0) * 1000);
  const [left, count] = useState(() => Number(cfg.retry || 0));
  const tried = !!feedback;
  const locked = left > 0;
  useEffect(() => {
    if (!locked) return;
    const tick = () => count(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    const id = window.setInterval(tick, 500);
    window.addEventListener("pageshow", tick);
    return () => {
      clearInterval(id);
      window.removeEventListener("pageshow", tick);
    };
  }, [until, locked]);
  async function verify() {
    if (current.current || locked || busy || !input.current?.value.trim()) {
      input.current?.focus();
      return;
    }
    const controller = new AbortController();
    current.current = controller;
    const body = new URLSearchParams({ continue: "inline", pin: input.current.value, lang });
    input.current.value = "";
    sending(true);
    reveal(false);
    report(undefined);
    let leaving = false;
    try {
      const res = await fetch("/pin/" + encodeURIComponent(cfg.slug!), {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        redirect: "manual",
        referrerPolicy: "no-referrer",
        headers: { Accept: "application/json" },
        body,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        report("wrong");
        input.current?.focus();
        return;
      }
      if (res.status === 429) {
        const seconds = Number(res.headers.get("Retry-After"));
        if (!Number.isFinite(seconds) || seconds <= 0) throw Error();
        delay(Date.now() + seconds * 1000);
        count(seconds);
        report("locked");
        return;
      }
      if ([404, 409, 410].includes(res.status) || res.type === "opaqueredirect") {
        location.replace("/pin/" + encodeURIComponent(cfg.slug!));
        leaving = true;
        return;
      }
      if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) throw Error();
      const { target } = await res.json();
      if (controller.signal.aborted) return;
      if (typeof target !== "string" || !["http:", "https:"].includes(new URL(target).protocol))
        throw Error();
      location.assign(target);
      leaving = true;
    } catch {
      if (!controller.signal.aborted) {
        report("offline");
        input.current?.focus();
      }
    } finally {
      if (!leaving && controller === current.current) {
        current.current = null;
        sending(false);
      }
    }
  }
  useEffect(() => {
    const clear = () => {
      current.current?.abort();
      current.current = null;
      if (input.current) input.current.value = "";
      reveal(false);
      sending(false);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) clear();
    };
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    return () => {
      current.current?.abort();
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  const remaining =
    String(Math.floor(left / 60)).padStart(2, "0") + ":" + String(left % 60).padStart(2, "0");
  return (
    <form
      method="post"
      action={"/pin/" + encodeURIComponent(cfg.slug!)}
      onSubmit={(e) => {
        e.preventDefault();
        void verify();
      }}
    >
      <input type="hidden" name="continue" value="browser" />
      <input type="hidden" name="lang" value={lang} />
      <label htmlFor="pin-input">{t.pinLabel}</label>
      <div className="visit-field">
        <LockKeyhole size={18} aria-hidden="true" />
        <input
          ref={input}
          name="pin"
          id="pin-input"
          type={visible ? "text" : "password"}
          required
          disabled={locked}
          readOnly={busy}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck="false"
          placeholder="••••"
          maxLength={72}
          dir="ltr"
          pattern=".*\S.*"
          autoFocus={tried && !locked}
          aria-invalid={feedback === "wrong"}
          aria-describedby={tried ? "pin-feedback" : "pin-note"}
        />
        <button
          type="button"
          onClick={() => {
            reveal(!visible);
            input.current?.focus();
          }}
          disabled={locked || busy}
          aria-pressed={visible}
          aria-label={visible ? c.hide : c.show}
        >
          {visible ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </div>
      {tried && (
        <div
          className={"pin-feedback" + (feedback === "locked" && !locked ? " resolved" : "")}
          id="pin-feedback"
          role={locked ? "status" : "alert"}
          aria-live={locked ? "off" : "polite"}
        >
          {locked ? (
            <>
              {t.wait} <strong role="timer">{remaining}</strong>
            </>
          ) : feedback === "locked" ? (
            <>
              <Check size={17} />
              {t.unlocked}
            </>
          ) : feedback === "offline" ? (
            t.offline
          ) : (
            c.wrong
          )}
        </div>
      )}
      <button type="submit" className="visit-action" disabled={locked || busy}>
        {busy ? t.check : c.unlock}
        <ArrowRight size={18} />
      </button>
    </form>
  );
}

function Preview({ t, lang }: { t: Words; lang: string }) {
  const theme = useNavigationMode();
  const forge = cfg.qr && previewForgeURL(cfg.qr, { lang, theme });
  const c = useText(),
    limited = cfg.hostOnly === "true";
  const target = cfg.destination || "";
  let hostname = target,
    address = "";
  if (!limited) {
    try {
      const parsed = new URL(target);
      hostname = parsed.host;
      address = target;
    } catch {
      /* the server is authoritative */
    }
  }
  return (
    <>
      <div className="visit-destination">
        <div>
          <span>{limited ? c.mainHost : t.main}</span>
          {!limited && <Copy value={target} label="copyUrl" />}
        </div>
        <bdi dir="ltr">{hostname}</bdi>
        {address && <code dir="ltr">{address}</code>}
        {cfg.stripped && (
          <small>
            <ShieldCheck size={15} />
            {t.cleaned} · {cfg.stripped.split(", ").length}
          </small>
        )}
      </div>
      {cfg.routed === "true" && (
        <p className="route-hint">
          <Route size={16} />
          {t.routed}
        </p>
      )}
      <a
        className="visit-action"
        href={"/" + encodeURIComponent(cfg.slug!) + "?direct=true"}
        rel="noreferrer"
      >
        {c.go}
        <ArrowUpRight size={18} />
      </a>
      {forge && (
        <a className="visit-link" href={forge} rel="noreferrer" target="_blank" title={t.qrHint}>
          <QrCode size={16} />
          {c.design}
        </a>
      )}
    </>
  );
}

function App() {
  const { lang, t: c } = useShell();
  const t = words(lang),
    kind = state();
  const title =
    kind === "missing"
      ? c.notFound
      : kind === "down"
        ? cfg.code === "503"
          ? c.unavailable
          : c.failed
        : t[kind];
  const info =
    kind === "pin"
      ? t.enter
      : kind === "preview"
        ? cfg.limited === "true"
          ? t.limit
          : t.previewHint
        : kind === "down"
          ? cfg.code === "503"
            ? c.retryVisit
            : c.failed
          : t[`${kind}Hint`];
  const alias = cfg.slug || location.pathname.split("/").pop();
  const retry =
    (kind === "paused" || cfg.code === "503") && !!alias && /^[a-zA-Z0-9_-]{2,64}$/.test(alias);
  useEffect(() => {
    document.title = title + " · LinkUp";
  }, [title]);
  return (
    <Locale.Provider value={c}>
      <div className="visit" data-kind={kind}>
        <article className="visit-panel">
          <Beacon kind={kind} />
          <div className="visit-body">
            {cfg.slug && (
              <div className="visit-address">
                <Link2 size={14} />
                <bdi dir="ltr">
                  {cfg.base || location.host}/{cfg.slug}
                </bdi>
              </div>
            )}
            <h1>{title}</h1>
            <p className="visit-info">{info}</p>
            {kind === "pin" ? (
              <PIN lang={lang} t={t} />
            ) : kind === "preview" ? (
              <Preview t={t} lang={lang} />
            ) : retry ? (
              <a href={"/preview/" + encodeURIComponent(alias!)} className="visit-action">
                <RefreshCw size={16} />
                {t.retry}
              </a>
            ) : (
              <a className="visit-action quiet" href="/">
                <ChevronLeft size={17} />
                {c.back}
              </a>
            )}
          </div>
          <div className="visit-note" id="pin-note">
            <ShieldCheck size={17} />
            <span>
              {kind === "pin" ? t.pinPrivate : kind === "preview" ? t.privacy : t.noProfile}
            </span>
          </div>
        </article>
      </div>
    </Locale.Provider>
  );
}
createRoot(main).render(<App />);
