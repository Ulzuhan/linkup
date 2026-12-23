type Preferences = { lang: string; theme?: string };
function appearance(query: URLSearchParams, ui?: Preferences) {
  if (ui && ["es", "en", "fr", "de"].includes(ui.lang)) query.set("lang", ui.lang);
  if (ui?.theme && ["light", "dark", "system"].includes(ui.theme)) query.set("kc_theme", ui.theme);
}

// The public preview only receives a short link from the server, never its private title.
export function previewForgeURL(href: string, ui: Preferences) {
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    appearance(url.searchParams, ui);
    return url.href;
  } catch {
    return;
  }
}

// Only explicitly selected fields cross the product boundary.
export function forgeURL(base: string, short: string, title?: string, ui?: Preferences) {
  const query = new URLSearchParams({ url: short, from: "linkup" });
  if (title?.trim()) query.set("title", Array.from(title.trim()).slice(0, 100).join(""));
  appearance(query, ui);
  return base.replace(/\/+$/, "") + "/new?" + query;
}
