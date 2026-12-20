import type { Lang } from "./i18n";
export const languageCodes = ["es", "en", "fr", "de"] as const;
export type Messages = Record<string, readonly [string, string, string, string]>;
export function dictionary<T extends Messages>(labels: T) {
  const all = languageCodes.map(
    (_, n) =>
      Object.fromEntries(Object.entries(labels).map(([key, values]) => [key, values[n]])) as Record<
        keyof T,
        string
      >,
  );
  return (lang: Lang) => all[languageCodes.indexOf(lang)] ?? all[1];
}
