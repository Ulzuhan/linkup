import { useState, useEffect } from "react";
import { Btn, cfg, Icon, Copy, Cleaned, useText, ErrorNote } from "./ui";
import { LinkArt } from "./LinkArt";
import { demo } from "./demo";
import type { Label } from "./i18n";
const examples = [
  "https://example.com/studio?utm_source=mail&lang=es&fbclid=89xp",
  "https://example.org/guide?chapter=3&utm_campaign=launch&gclid=chart",
  "https://example.net/travel?utm_medium=social&city=Oslo",
];
type CTA = { url: string; label: Label; name?: string };
function read(k: string) {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return null;
  }
}
function write(k: string, v: string) {
  try {
    if (v) sessionStorage.setItem(k, v);
    else sessionStorage.removeItem(k);
  } catch {
    /* optional */
  }
}
const signedOut = "kc_signed_out",
  attempted = "kc_sso_attempted";
function clearSSO() {
  write(signedOut, "");
  write(attempted, "");
}
function useAccount() {
  const [cta, set] = useState<CTA>({ url: "/auth/login", label: "login" });
  useEffect(() => {
    const current = new URL(location.href);
    if (current.searchParams.get("signed_out") === "1") {
      write(signedOut, "1");
      current.searchParams.delete("signed_out");
      history.replaceState(null, "", current);
    }
    const entry = cfg.sessionUrl;
    if (!entry) return;
    const suppress =
      current.searchParams.has("error") ||
      read(signedOut) === "1" ||
      Date.now() - Number(read(attempted)) < 60000;
    const abort = new AbortController(),
      timer = setTimeout(() => abort.abort(), 4000);
    fetch(entry, {
      credentials: "include",
      cache: "no-store",
      signal: abort.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (!s?.signed_in) return;
        if (s.tool_access === "granted") {
          if (!suppress) {
            write(attempted, String(Date.now()));
            location.replace("/auth/login");
            return;
          }
          set({
            url: "/auth/login",
            label: "continueAs",
            name: String(s.name || "KaiCorp").slice(0, 40),
          });
        } else if (
          ["pending", "requestable", "invite_only"].includes(s.tool_access)
        ) {
          let url = new URL("/", entry).href;
          try {
            const a = new URL(s.account_url);
            if (
              a.protocol === "https:" ||
              (a.protocol === "http:" &&
                ["localhost", "127.0.0.1", "[::1]"].includes(a.hostname))
            )
              url = a.href;
          } catch {
            /* use account origin */
          }
          set({
            url,
            label:
              s.tool_access === "pending"
                ? "pending"
                : s.tool_access === "requestable"
                  ? "enroll"
                  : "invite",
          });
        }
      })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, []);
  return cta;
}
export function Landing() {
  const t = useText(),
    cta = useAccount();
  const [index, select] = useState(0),
    [raw, set] = useState(examples[0]),
    result = demo(raw.trim());
  return (
    <>
      <section className="lu-hero">
        <div className="lu-pitch">
          <div className="lu-kicker">
            <span /> KaiCorp Labs &nbsp; / &nbsp; LinkUp
          </div>
          <h1>
            {t.hero}
            <br />
            <em>{t.hero2}</em>
          </h1>
          <p>{t.intro}</p>
          <div className="lu-row">
            <a className="lu-btn lu-primary" href={cta.url} onClick={clearSSO}>
              {cta.label === "login" ? t.access : t[cta.label]} {cta.name}
              <Icon name="arrow-right" />
            </a>
            {cfg.enroll && cta.label === "login" && (
              <a className="lu-btn" href={cfg.enroll}>
                {t.enroll}
              </a>
            )}
          </div>
        </div>
        <div className="lu-card lu-composer lu-demo">
          <LinkArt />
          <div className="lu-stack">
            <div className="lu-between">
              <h2>
                <label htmlFor="try">{t.demo}</label>
              </h2>
              <button
                className="lu-text"
                onClick={() => {
                  const next = (index + 1) % examples.length;
                  select(next);
                  set(examples[next]);
                }}
              >
                {t.example}
                <Icon name="arrow-right" />
              </button>
            </div>
            <input
              id="try"
              type="text"
              inputMode="url"
              spellCheck={false}
              autoComplete="off"
              dir="ltr"
              value={raw}
              onChange={(e) => set(e.target.value)}
              placeholder="https://example.com"
            />
            {result ? (
              <Cleaned data={result} />
            ) : raw ? (
              <ErrorNote error="invalid" />
            ) : null}
            <p className="lu-sm">
              <Icon name="shield" />
              {t.demoHint}
            </p>
          </div>
        </div>
      </section>
      <section className="lu-features">
        {(
          [
            ["sliders", "rules", "rulesDesc"],
            ["lock", "limits", "limitsDesc"],
            ["click", "stats", "statsDesc"],
          ] as const
        ).map(([icon, k, d]) => (
          <div key={k}>
            <span className="lu-tile">
              <Icon name={icon} />
            </span>
            <h2>{t[k]}</h2>
            <p>{t[d]}</p>
          </div>
        ))}
      </section>
    </>
  );
}
export function PublicPage() {
  const t = useText(),
    [visible, set] = useState(false);
  const pin = cfg.screen === "pin",
    preview = cfg.screen === "preview",
    limited = cfg.limited === "true",
    dead = cfg.expired === "true" || cfg.code === "410";
  const title = pin
    ? t.pinHead
    : preview
      ? t.preview
      : dead
        ? t.ended
        : cfg.code === "404"
          ? t.notFound
          : cfg.code === "503"
            ? t.unavailable
            : t.failed;
  const wait = cfg.error?.match(/(\d+) (seconds|minutes)/);
  return (
    <div className="lu-card lu-public lu-composer">
      <LinkArt />
      <div className="lu-stack">
        <h1>{title}</h1>
        {pin && (
          <form
            className="lu-stack"
            action={"/pin/" + encodeURIComponent(cfg.slug!)}
            method="post"
          >
            <input type="hidden" name="continue" value="browser" />
            <input type="hidden" name="lang" value={document.documentElement.lang} />
            <p>{t.pinInfo}</p>
            <code>/{cfg.slug}</code>
            {cfg.error && (
              <p role="alert" className="lu-error">
                {wait
                  ? t.wait +
                    " " +
                    wait[1] +
                    (wait[2] === "seconds" ? " s" : " min")
                  : t.wrong}
              </p>
            )}
            <label htmlFor="pin-input">PIN</label>
            <div className="lu-input">
              <Icon name="lock" />
              <input
                id="pin-input"
                name="pin"
                type={visible ? "text" : "password"}
                autoFocus
                required
                autoComplete="one-time-code"
                spellCheck={false}
              />
              <Btn
                label={visible ? t.hide : t.show}
                icon={visible ? "eye-off" : "eye"}
                onClick={() => set(!visible)}
              />
            </div>
            <button className="lu-btn lu-primary">
              {t.unlock}
              <Icon name="arrow-right" />
            </button>
          </form>
        )}
        {preview && (
          <>
            <code>
              {cfg.base}/{cfg.slug}
            </code>
            <p>{limited ? t.limitedNotice : t.notice}</p>
            <div className="lu-clean">
              <div className="lu-row">
                {limited ? t.mainHost : t.dest}
                {!limited && <Copy label="copyUrl" value={cfg.destination!} />}
              </div>
              <code>{cfg.destination}</code>
              {cfg.stripped && (
                <p className="lu-sm">
                  {t.removed} · {cfg.stripped}
                </p>
              )}
            </div>
            {!dead && (
              <div className="lu-row">
                <a
                  className="lu-btn lu-primary"
                  href={"/" + encodeURIComponent(cfg.slug!) + "?direct=true"}
                >
                  {t.go}
                  <Icon name="arrow-right" />
                </a>
                {cfg.forge && (
                  <a
                    href={cfg.qr}
                    className="lu-btn"
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Icon name="qr" />
                    QR-Forge
                  </a>
                )}
              </div>
            )}
          </>
        )}
        {cfg.code === "503" && <p role="status">{t.retryVisit}</p>}
        {dead && (
          <p>
            {cfg.reason?.includes("deactivated")
              ? t.paused
              : cfg.reason?.includes("click")
                ? t.spent
                : t.expired}
          </p>
        )}
        <a className="lu-text" href="/">
          <Icon name="arrow-left" />
          {t.back}
        </a>
      </div>
    </div>
  );
}
