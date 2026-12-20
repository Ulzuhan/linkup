import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { cfg, main, Locale, Btn } from "./ui";
import { useShell } from "./shell";
import { words } from "./library/i18n";
import { Dashboard } from "./Dashboard";
import { Landing } from "./Public";

const initial = new URLSearchParams(location.search);
function App() {
  const { lang, t } = useShell();
  const [notice, show] = useState(
    initial.has("error") ? "error" : initial.has("success") ? "ok" : "",
  );
  useEffect(() => {
    if (!["dashboard", "landing"].includes(cfg.screen ?? "")) return;
    const url = new URL(location.href);
    for (const key of ["success", "error"]) url.searchParams.delete(key);
    history.replaceState(null, "", url);
  }, []);
  useEffect(() => {
    const title = cfg.screen === "landing" ? t.hero + " " + t.hero2 : words(lang).links;
    document.title = title + " · LinkUp";
  }, [t, lang]);
  return (
    <Locale.Provider value={t}>
      <div className={cfg.screen === "dashboard" ? "lu lu-library" : "lu"}>
        {notice && (
          <div className="lu-between lu-card" role="status">
            <p>{notice === "ok" ? t.saved : t.failed}</p>
            <Btn icon="x" label={t.close} onClick={() => show("")} />
          </div>
        )}
        {cfg.screen === "landing" ? <Landing /> : <Dashboard lang={lang} />}
      </div>
    </Locale.Provider>
  );
}
createRoot(main).render(<App />);
