import { useEffect, useSyncExternalStore } from "react";
import { messages, type Lang } from "./i18n";

function subscribe(f: () => void) {
  window.addEventListener("linkup:locale", f);
  return () => window.removeEventListener("linkup:locale", f);
}
export function useShell() {
  const lang = useSyncExternalStore(subscribe, () => document.documentElement.lang) as Lang;
  const t = messages[lang] ?? messages.en;
  useEffect(() => {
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
  return { lang, t };
}

function navigationMode() {
  return (
    document.querySelector<HTMLElement>(".kn [data-kn-mode][aria-pressed=true]")?.dataset.knMode ||
    document.documentElement.dataset.theme
  );
}
function subscribeMode(sync: () => void) {
  document.addEventListener("kc:appearance", sync);
  window.addEventListener("pageshow", sync);
  window.addEventListener("storage", sync);
  return () => {
    document.removeEventListener("kc:appearance", sync);
    window.removeEventListener("pageshow", sync);
    window.removeEventListener("storage", sync);
  };
}
export function useNavigationMode() {
  return useSyncExternalStore(subscribeMode, navigationMode);
}
