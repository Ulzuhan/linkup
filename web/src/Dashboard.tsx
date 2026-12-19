import { useMemo } from "react";
import { locale, I18nContext } from "./library/model";
import { Workspace } from "./library/Workspace";
import type { Lang } from "./i18n";

// Follow the suite's locale without resetting searches or unsaved edits.
export function Dashboard({ lang }: { lang: Lang }) {
  const prefs = useMemo(() => locale({ lang }), [lang]);
  return (
    <I18nContext.Provider value={prefs}>
      <div className="library">
        <Workspace />
      </div>
    </I18nContext.Provider>
  );
}
