import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  Check,
  Download,
  KeyRound,
  Languages,
  Monitor,
  Moon,
  Palette,
  SlidersHorizontal,
  Sun,
  Upload,
  Webhook,
  ChevronDown,
} from "lucide-react";
import { Locale, main, useText } from "../ui";
import { useShell } from "../shell";
import { type Lang } from "../i18n";
import { words } from "./i18n";
import { Transfer } from "./Transfer";
import { Connections } from "./Connections";

const languages = { en: "English", es: "Español", fr: "Français", de: "Deutsch" } as const;
const modes = { light: Sun, dark: Moon, system: Monitor };
const tabs = {
  general: SlidersHorizontal,
  import: Upload,
  export: Download,
  api: KeyRound,
  webhooks: Webhook,
};
type Tab = keyof typeof tabs;
const groups = [
  ["workspace", ["general"]],
  ["transfer", ["import", "export"]],
  ["connect", ["api", "webhooks"]],
] as const;
const search = new URLSearchParams(location.search);
const active =
  search.get("tab") ||
  ({ "#api-keys": "api", "#webhooks": "webhooks", "#data": "import" } as Record<string, string>)[
    location.hash
  ];
const tab: Tab = Object.hasOwn(tabs, active) ? (active as Tab) : "general";
const folder = search.get("folder") || "";
function href(target: Tab) {
  if (target === "general") return "/settings";
  return (
    "/settings?tab=" +
    target +
    (folder && (target === "import" || target === "export")
      ? "&folder=" + encodeURIComponent(folder)
      : "")
  );
}
function navigationMode() {
  return (
    document.querySelector<HTMLElement>(".kn-theme [aria-pressed=true]")?.dataset.knMode ||
    document.documentElement.dataset.theme
  );
}
function Preferences({ lang }: { lang: Lang }) {
  const common = useText(),
    t = words(lang);
  const [mode, change] = useState(navigationMode);
  useEffect(() => {
    const sync = () => change(navigationMode());
    document.addEventListener("kc:appearance", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("storage", sync);
    return () => {
      document.removeEventListener("kc:appearance", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return (
    <>
      <section className="st-panel">
        <h2>
          <Palette />
          {common.appearance}
        </h2>
        <div className="appearance" role="group" aria-label={common.appearance}>
          {(Object.keys(modes) as Array<keyof typeof modes>).map((key) => {
            const Glyph = modes[key];
            return (
              <button
                key={key}
                aria-pressed={mode === key}
                onClick={() =>
                  document.dispatchEvent(new CustomEvent("kc:set-theme", { detail: key }))
                }
              >
                <span className={"st-mini st-mini-" + key} aria-hidden="true">
                  <span className="st-mini-nav" />
                  <span className="st-mini-list">
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
                <span>
                  <Glyph size={17} />
                  {common[key]}
                  {key === mode && <Check size={17} />}
                </span>
              </button>
            );
          })}
        </div>
        <p className="st-note">{t.themeNote}</p>
      </section>
      <section className="st-panel">
        <h2>
          <Languages />
          {common.language}
        </h2>
        <div className="language-grid" role="group" aria-label={common.language}>
          {Object.entries(languages).map(([key, name]) => (
            <button
              type="button"
              key={key}
              lang={key}
              aria-pressed={key === lang}
              onClick={(event) => {
                document
                  .querySelector<HTMLAnchorElement>(`.kn-languages a[lang="${key}"]`)
                  ?.click();
                event.currentTarget.focus({ preventScroll: true });
              }}
            >
              <span>{key.toUpperCase()}</span>
              {name}
              {key === lang && <Check size={16} />}
            </button>
          ))}
        </div>
        <p className="st-note">{t.langNote}</p>
      </section>
    </>
  );
}

function App() {
  const { lang, t: common } = useShell();
  const t = words(lang);
  const TabIcon = tabs[tab];
  useEffect(() => {
    document.title = t[tab] + " · " + common.settings + " · LinkUp";
  }, [t, common]);
  return (
    <Locale.Provider value={common}>
      <div className="st" data-tab={tab}>
        <aside>
          <a href="/" className="st-back">
            <ArrowLeft size={16} />
            {t.back}
          </a>
          <nav aria-label={common.settings}>
            {groups.map(([key, items]) => (
              <div key={key}>
                <span className="st-eyebrow">{t[key]}</span>
                {items.map((name) => {
                  const Glyph = tabs[name];
                  return (
                    <a
                      key={name}
                      href={href(name)}
                      aria-current={tab === name ? "page" : undefined}
                    >
                      <Glyph size={17} />
                      {t[name]}
                    </a>
                  );
                })}
              </div>
            ))}
          </nav>
          <label className="st-mobile">
            <TabIcon size={17} />
            <select
              aria-label={common.settings}
              value={tab}
              onChange={(e) => location.assign(href(e.target.value as Tab))}
            >
              {groups.map(([key, items]) => (
                <optgroup key={key} label={t[key]}>
                  {items.map((v) => (
                    <option key={v} value={v}>
                      {t[v]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <ChevronDown size={16} />
          </label>
        </aside>
        <div className="st-main">
          <div className="st-heading">
            <div className="st-eyebrow">
              <i />
              {common.settings}
            </div>
            <h1>{tab === "general" ? t.personal : t[tab]}</h1>
            <p>{t[`${tab}Intro`]}</p>
          </div>
          {tab === "general" ? (
            <Preferences lang={lang} />
          ) : tab === "import" || tab === "export" ? (
            <Transfer lang={lang} section={tab} folder={folder} />
          ) : (
            <Connections lang={lang} section={tab} />
          )}
        </div>
      </div>
    </Locale.Provider>
  );
}
createRoot(main).render(<App />);
