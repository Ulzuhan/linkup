import { useEffect, useSyncExternalStore, useState } from "react";
import { createRoot } from "react-dom/client";
import { cfg, main, Locale, Btn } from "./ui";
import { messages, type Lang } from "./i18n";
import { words } from "./library/i18n";
import { Dashboard } from "./Dashboard";
import { Settings } from "./Settings";
import { Landing, PublicPage } from "./Public";

const initial = new URLSearchParams(location.search);
function subscribe(f: () => void) {
  window.addEventListener("linkup:locale", f);
  return () => window.removeEventListener("linkup:locale", f);
}
function App() {
  const lang = useSyncExternalStore(subscribe, () => document.documentElement.lang) as Lang;
  const t = messages[lang] ?? messages.en;
  const [notice, show] = useState(
    initial.has("error") ? "error" : initial.has("success") ? "ok" : "",
  );
  useEffect(() => {
    if (!["dashboard", "landing", "settings"].includes(cfg.screen ?? "")) return;
    const url = new URL(location.href);
    for (const key of ["success", "error", "new_key"]) url.searchParams.delete(key);
    history.replaceState(null, "", url);
    initial.delete("new_key");
  }, []);
  useEffect(() => {
    const title =
      cfg.screen === "landing"
        ? t.hero + " " + t.hero2
        : cfg.screen === "dashboard"
          ? words(lang).links
          : cfg.screen === "settings"
            ? t.settings
            : cfg.screen === "pin"
              ? t.pinHead
              : cfg.screen === "preview"
                ? t.preview
                : cfg.code === "410"
                  ? t.ended
                  : cfg.code === "404"
                    ? t.notFound
                    : cfg.code === "503"
                      ? t.unavailable
                      : t.failed;
    document.title = title + " · LinkUp";
    const skip = document.querySelector(".skip"),
      by = document.querySelector(".ftr-by span"),
      privacy = document.querySelector('.ftr a[href*="/privacy/"]'),
      account = document.querySelector('.ftr a[href*="account."]');
    const source = document.querySelector(".ftr [data-source]");
    if (source) source.textContent = t.source;
    if (skip) skip.textContent = t.skip;
    if (by?.firstChild) by.firstChild.nodeValue = t.made + " ";
    if (privacy) privacy.textContent = t.privacy;
    if (account) account.textContent = t.account;
  }, [t]);
  const [key] = useState(() => initial.get("new_key") || "");
  return (
    <Locale.Provider value={t}>
      <div className={cfg.screen === "dashboard" ? "lu lu-library" : "lu"}>
        {notice && (
          <div className="lu-between lu-card" role="status">
            <p>{notice === "ok" ? t.saved : t.failed}</p>
            <Btn icon="x" label={t.close} onClick={() => show("")} />
          </div>
        )}
        {cfg.screen === "landing" ? (
          <Landing />
        ) : cfg.screen === "dashboard" ? (
          <Dashboard lang={lang} />
        ) : cfg.screen === "settings" ? (
          <Settings newKey={key} />
        ) : (
          <PublicPage />
        )}
      </div>
    </Locale.Provider>
  );
}
createRoot(main).render(<App />);
