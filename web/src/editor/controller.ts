import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  type RefObject,
} from "react";
import { api, failure, type Domain } from "../model";
import { useText } from "../ui";
import { useI18n, useLibrary, linkedFolder, type Link as Item } from "../library/model";
import { words, type Key } from "./i18n";
import {
  clientErrors,
  initialDraft,
  defaultVisitor,
  ruleKeys,
  previewInput,
  saveValues,
  nowSeconds,
  isVariant,
  isRule,
  variantIndex,
  type Decision,
  type Draft,
  type Panel,
  type Visitor,
} from "./draft";

type Dialog = "confirm" | "discard" | "revert" | "route" | "qr" | "manual";
export type Guard = RefObject<(() => boolean) | null>;
export type EditorProps = { item?: Item; guard: Guard; simulate?: boolean };
type Preview = { token: string; result?: Decision; error?: ReturnType<typeof failure> };

function useDecision(d: Draft, visitor: Visitor, saved: boolean) {
  const [attempt, retry] = useState(0);
  const [preview, show] = useState<Preview>();
  // An expiration can pass while the editor stays open.
  useEffect(() => {
    if (!d.until || d.hours || d.until <= nowSeconds()) return;
    let id: number;
    function check() {
      const left = d.until * 1000 - Date.now();
      if (left <= 0) retry((n) => n + 1);
      else id = window.setTimeout(check, Math.min(left + 40, 2147483647));
    }
    check();
    return () => clearTimeout(id);
  }, [d.until, d.hours]);
  // Serialize only routing inputs. Updating the title, PIN or tags should
  // neither transmit their contents nor reroll a weighted visit.
  const payload = JSON.stringify(previewInput(d, visitor, saved));
  const token = visitor.turn + ":" + attempt + ":" + payload;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<Decision>("library/simulate", "POST", JSON.parse(payload), controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) show({ token, result });
        })
        .catch((error) => {
          if (!controller.signal.aborted) show({ token, error: failure(error) });
        });
    }, 145);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [token, payload]);
  const pending = preview?.token !== token;
  return {
    decision: pending ? undefined : preview.result,
    previous: preview?.result,
    pending,
    fault: pending ? undefined : preview.error,
    retry: () => retry((n) => n + 1),
  };
}

function useDomains(saved: boolean) {
  const [list, setList] = useState<Domain[]>([]);
  const [error, fail] = useState<ReturnType<typeof failure>>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (saved) return;
    const cancel = new AbortController();
    api<{ domains: Domain[] }>("domains", "GET", undefined, cancel.signal)
      .then((data) => {
        if (!cancel.signal.aborted) setList(data.domains.filter((d) => d.is_verified));
      })
      .catch((e) => {
        if (!cancel.signal.aborted) fail(failure(e));
      });
    return () => cancel.abort();
  }, [saved, attempt]);
  return {
    domains: list,
    domainError: error,
    refreshDomains: () => {
      fail(undefined);
      retry((n) => n + 1);
    },
  };
}
function firstPanel(d: Draft): Panel | null {
  if (
    d.paused ||
    d.protected ||
    (d.until && d.until <= nowSeconds()) ||
    (d.limit && d.clicks >= +d.limit)
  )
    return "access";
  if (d.ab) return "ab";
  if (ruleKeys(d).length) return "rules";
  return null;
}
function errorPanel(key: string) {
  if (isRule(key) || key === "rules") return "rules";
  if (isVariant(key) || key === "names" || key === "weights") return "ab";
  if (["limit", "pin", "until"].includes(key)) return "access";
  return null;
}
export function focusField(key: string) {
  requestAnimationFrame(() => {
    const input = Array.from(
      document.querySelectorAll<HTMLElement>(".link-editor [data-fix]"),
    ).find((x) => x.dataset.fix === key);
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "center" });
  });
}
function useEditorState({ item, guard, simulate }: EditorProps) {
  const { v, q, back, commit, mutating, clearError, error, busy } = useLibrary();
  const { lang, t: labels } = useI18n();
  const legacy = useText();
  const t = useMemo(() => words(lang), [lang]);
  const link = item?.raw,
    saved = !!link;
  const [initial] = useState(() => initialDraft(link, linkedFolder(v, q.scope).id));
  const [draft, setDraft] = useState(initial);
  // A library refresh can bring in new visits. Refresh counters only. Keep
  // the original configuration as the baseline for a minimal, safe PATCH.
  const latest = v.items.find((a) => a.id === link?.id)?.raw ?? link;
  const d =
    latest && latest.click_count > draft.clicks ? { ...draft, clicks: latest.click_count } : draft;
  const [visitor, setVisitor] = useState(() => defaultVisitor(initial, lang));
  const [panel, expand] = useState<Panel | null>(() => firstPanel(initial));
  const [tab, select] = useState<"editor" | "simulate">(simulate ? "simulate" : "editor");
  const [modal, dialog] = useState<Dialog | null>(null);
  const [submitted, submit] = useState(false);
  const [manual, stash] = useState("");
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const counter = useRef(0);
  const domainInfo = useDomains(saved);
  const preview = useDecision(d, visitor, saved);
  const { decision, fault, pending } = preview;
  const dirtyNow = JSON.stringify(draft) !== JSON.stringify(initial);
  const removed = (latest?.ab_variants || []).filter(
    (a) => a.click_count > 0 && (!d.ab || !d.variants.some((b) => b.name.trim() === a.name)),
  );
  const errors: Record<string, Key> = { ...decision?.errors, ...clientErrors(d, link) };
  if (error === "conflict") errors.slug = "aliasTaken";
  const past =
    d.until > 0 && !d.hours && d.until !== (link?.expires_at || 0) && d.until <= nowSeconds();
  const tooLow = d.limit !== "" && +d.limit !== (link?.max_clicks || 0) && +d.limit <= d.clicks;
  const block = Object.keys(errors).length > 0;
  function notify(message: string) {
    const id = ++counter.current;
    setToast({ id, message });
    return id;
  }
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2100);
    return () => clearTimeout(timer);
  }, [toast]);
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      return notify(t.copied);
    } catch {
      stash(text);
      dialog("manual");
      return null;
    }
  }
  function move(next: "editor" | "simulate") {
    select(next);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" }));
  }
  function change(delta: Partial<Draft>) {
    if (mutating) return;
    clearError();
    setDraft((old) => ({ ...old, ...delta }));
    if ("protected" in delta || "pin" in delta) setVisitor((old) => ({ ...old, granted: false }));
    if ("ab" in delta || "variants" in delta)
      setVisitor((old) => {
        if (delta.ab === false) return { ...old, pick: "" };
        if (delta.ab === true) return { ...old, pick: "v0" };
        return old.pick && delta.variants && variantIndex(old.pick) >= delta.variants.length
          ? { ...old, pick: "" }
          : old;
      });
  }
  function visit(patch: Partial<Visitor>) {
    setVisitor((old) => ({ ...old, ...patch }));
  }
  function fix(key: string) {
    select("editor");
    const fold = errorPanel(key);
    if (fold) expand(fold);
    focusField(key);
  }
  useEffect(() => {
    if (error === "conflict") {
      select("editor");
      focusField("slug");
    }
  }, [error]);
  function save(confirmed = false) {
    if (busy || mutating || pending || !decision) return;
    submit(true);
    if (block || past || tooLow) {
      dialog(null);
      fix(Object.keys(errors)[0] || (past ? "until" : "limit"));
      return;
    }
    if (removed.length && !confirmed) {
      dialog("confirm");
      return;
    }
    dialog(null);
    const values = saveValues(d, link);
    if (!Object.keys(values).length) {
      back();
      return;
    }
    void commit(link ? { action: "edit", ids: [link.id], values } : { action: "create", values });
  }
  function revert() {
    dialog(null);
    setDraft(initial);
    setVisitor(defaultVisitor(initial, lang));
    submit(false);
    expand(firstPanel(initial));
    clearError();
  }
  function intercept() {
    if (mutating) return true;
    if (modal) {
      dialog(null);
      return true;
    }
    if (!dirtyNow) return false;
    dialog("discard");
    return true;
  }
  function leave() {
    if (!intercept()) back();
  }
  useLayoutEffect(() => {
    guard.current = intercept;
    return () => {
      guard.current = null;
    };
  });
  useEffect(() => {
    if (!dirtyNow) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyNow]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !modal &&
        !document.querySelector('dialog[open], [aria-expanded="true"].kn-trigger') &&
        (e.target === document.body ||
          (e.target instanceof HTMLElement && e.target.closest(".link-editor")))
      ) {
        e.preventDefault();
        leave();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  });
  const failureText = error
    ? labels[error]
    : fault
      ? fault === "failed"
        ? t.failed
        : legacy[fault]
      : submitted && (block || past || tooLow)
        ? t.badLink
        : "";
  return {
    item,
    link,
    latest,
    saved,
    lang,
    t,
    legacy,
    labels,
    d,
    change,
    visitor,
    visit,
    panel,
    expand,
    tab,
    move,
    modal,
    dialog,
    submitted,
    toast,
    notify,
    manual,
    copy,
    dirtyNow,
    removed,
    errors,
    block,
    past,
    tooLow,
    fix,
    mutating,
    busy,
    failureText,
    save,
    revert,
    leave,
    back,
    ...domainInfo,
    ...preview,
  };
}
export const EditorContext = createContext<ReturnType<typeof useEditorState> | null>(null);
export const useEditor = () => useContext(EditorContext)!;
export { useEditorState };
