import { useState, useEffect } from "react";
import { cfg, Icon, Cleaned, useText, ErrorNote } from "./ui";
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
