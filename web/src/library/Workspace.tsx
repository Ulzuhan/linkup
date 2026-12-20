import { noSelection, batchOf, type Selection } from "./selection";
import { useState, useRef, useEffect, useCallback } from "react";
import { Import } from "../Settings";
import { useText } from "../ui";
import { status } from "../model";
import { CheckCircle2, AlertCircle, X, RotateCcw } from "lucide-react";
import { Side, Headline, Overview, Toolbar } from "./Library";
import { List } from "./List";
import { Dialog } from "./Dialog";
import { Editor } from "../Editor";
import { type Label, strings } from "./i18n";
import {
  readQuery,
  request,
  params,
  defaults,
  ModelContext,
  useI18n,
  write,
  mapItem,
  type Result,
  type View,
  type Model,
  type Query,
  type Panel,
  type Command,
} from "./model";

type Message = { key: Label; amount?: number; undo?: string; negative?: boolean };
const issue = (e: unknown): Label =>
  e instanceof Error && Object.hasOwn(strings, e.message) ? (e.message as Label) : "error";
function result(cmd: Command, after: Result, prior: View): Message {
  let key: Label = "saved";
  switch (cmd.action) {
    case "undo":
      key = "undone";
      break;
    case "delete":
      key = "removed";
      break;
    case "create":
      key = "createdLink";
      break;
    case "folder":
      key = "createdFolder";
      break;
    case "removeFolder":
      key = "deletedFolder";
      break;
    case "favorite":
      key = prior.items.find((a) => a.id === cmd.ids?.[0])?.favorite ? "removedFav" : "addedFav";
      break;
    case "pause":
    case "resume":
    case "move":
      key = after.changed > 1 ? "changed" : cmd.action === "move" ? "moved" : "changedOne";
  }
  return { key: after.changed ? key : "unchanged", amount: after.changed, undo: after.undo };
}

export function Workspace() {
  const { lang, t, phrase } = useI18n();
  const [q, setQuery] = useState<Query>(readQuery);
  const [view, setView] = useState<View | null>(null);
  const [stack, setStack] = useState<Panel[]>([]);
  const [busy, setBusy] = useState(true),
    [mutating, setMutating] = useState(false);
  const [loadError, setFailed] = useState<Label | "">("");
  const [sel, setSel] = useState<Selection>(noSelection);
  useEffect(() => setSel(noSelection), [lang]);
  const [error, setError] = useState<Label | "">("");
  const [msg, notify] = useState<Message | null>(null);
  const [refresh, reload] = useState(0);
  const last = useRef<AbortController | null>(null);
  const rendered = useRef("");
  const revision = useRef("");
  const legacy = useText();
  const updating = useRef(false);
  const parentFocus = useRef<HTMLElement | null>(null);
  const goTop = useRef(false);
  const prevQuery = useRef<Query>(defaults);
  const layer = stack.at(-1);
  const editorGuard = useRef<(() => boolean) | null>(null);
  const [entry] = useState(() => new URLSearchParams(location.search));
  const opened = useRef(false);
  const toast = msg && (
    <div className={"toast" + (msg.negative ? " fault" : "")} role="status">
      {msg.negative ? <AlertCircle /> : <CheckCircle2 />}
      <span>{phrase(msg.key, msg.amount || 0)}</span>
      {msg.undo && (
        <button
          type="button"
          className="text-btn"
          onClick={() => commit({ action: "undo", undo: msg.undo })}
        >
          {t.undo}
        </button>
      )}
      <button type="button" className="icon-btn" aria-label={t.close} onClick={() => notify(null)}>
        <X size={16} />
      </button>
    </div>
  );
  useEffect(() => {
    if (!msg) return;
    const id = setTimeout(() => notify(null), msg.undo ? 9000 : 3600);
    return () => clearTimeout(id);
  }, [msg]);
  const apply = useCallback(
    (target: Query, snapshot: View) => {
      const next = { ...target, page: snapshot.page, scope: snapshot.scope };
      rendered.current = String(params(next, lang));
      if (revision.current !== snapshot.revision) setSel(noSelection);
      revision.current = snapshot.revision;
      setView(snapshot);
      if (next.scope !== target.scope || target.page !== next.page) setQuery(next);
      setBusy(false);
      setFailed("");
      if (goTop.current) {
        goTop.current = false;
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    },
    [lang],
  );
  useEffect(() => {
    const key = String(params(q, lang));
    if (key === rendered.current) {
      setBusy(false);
      setFailed("");
      return;
    }
    const controller = new AbortController();
    last.current = controller;
    setBusy(true);
    setFailed("");
    request(q, lang, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) apply(q, data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setBusy(false);
          setFailed(issue(e));
        }
      });
    return () => controller.abort();
  }, [q, lang, apply, refresh]);
  useEffect(() => {
    const check = () => {
      if (
        !updating.current &&
        document.visibilityState === "visible" &&
        !document.querySelector("dialog[open]")
      ) {
        rendered.current = "";
        setSel(noSelection);
        reload((r) => r + 1);
      }
    };
    // Refresh budgets and counters on return, without replacing unsaved input.
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) check();
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", restored);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", restored);
    };
  }, []);
  useEffect(() => {
    // Do not persist pasted search URLs in history.
    const param = String(params({ ...q, q: "" }, lang));
    const url = "/?" + param;
    history.replaceState(history.state, "", url);
  }, [q, lang]);
  useEffect(() => {
    if (!view || stack.length || sel.all || Object.keys(sel.marked).length) return;
    const id = setInterval(() => {
      if (
        !updating.current &&
        document.visibilityState === "visible" &&
        !document.querySelector("dialog[open], .popover")
      ) {
        rendered.current = "";
        reload((r) => r + 1);
      }
    }, 30000);
    return () => clearInterval(id);
  }, [view, stack, sel]);
  const open = useCallback((panel: Panel, replace = false) => {
    if (updating.current) return;
    if (!document.querySelector("dialog[open]")) {
      parentFocus.current = document.activeElement as HTMLElement;
      if (!history.state?.linkupPanel) history.pushState({ linkupPanel: true }, "", location.href);
    }
    setStack((s) => [...(replace ? s.slice(0, -1) : s), panel]);
    setError("");
    notify(null);
  }, []);
  useEffect(() => {
    if (!view || opened.current) return;
    opened.current = true;
    // Only select a unique link already visible on the authenticated page.
    const edit = entry.get("edit");
    const simulate = entry.get("tab") === "simulate";
    if (entry.get("compose") === "1") open({ kind: "form", simulate });
    else if (edit) {
      const matches = view.items.filter((row) => row.slug === edit);
      if (matches.length === 1) open({ kind: "form", item: matches[0], simulate });
    }
  }, [view, open, entry]);
  const clear = useCallback(() => {
    editorGuard.current = null;
    setError("");
    setStack([]);
    requestAnimationFrame(() => {
      // A new click or tap takes precedence over restoring keyboard focus.
      if (
        !document.querySelector("dialog[open]") &&
        (document.activeElement === document.body || !document.activeElement)
      ) {
        const node = parentFocus.current;
        if (node?.isConnected && node !== document.body) node.focus({ preventScroll: true });
        else document.getElementById("main")?.focus({ preventScroll: true });
      }
    });
  }, []);
  const close = useCallback(() => {
    if (updating.current) return;
    if (history.state?.linkupPanel) history.back();
    clear();
  }, [clear]);
  const back = () => {
    if (stack.length <= 1) close();
    else {
      setStack((s) => s.slice(0, -1));
      setError("");
    }
  };
  useEffect(() => {
    const popped = () => {
      if (stack.length) {
        if (editorGuard.current?.()) {
          history.pushState({ linkupPanel: true }, "", location.href);
          return;
        }
        clear();
        return;
      }
      if (history.state?.linkupPanel) history.replaceState(null, "", location.href);
    };
    window.addEventListener("popstate", popped);
    return () => window.removeEventListener("popstate", popped);
  }, [stack.length, clear]);
  const update = useCallback((patch: Partial<Query>, scroll = false) => {
    if (updating.current) return;
    if (scroll) goTop.current = true;
    if ("q" in patch || "state" in patch || "scope" in patch || "extra" in patch)
      setSel(noSelection);
    setQuery((old) => ({ ...old, page: 1, ...patch }));
    if (scroll) window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  const setScope = (scope: string) => {
    if (stack.length) close();
    update({ ...defaults, scope, sort: q.sort, size: q.size }, true);
  };
  const copy = async (value: string, dest = false) => {
    try {
      await navigator.clipboard.writeText(value);
      notify({ key: dest ? "copiedDest" : "copied" });
    } catch {
      open({ kind: "manual", value });
    }
  };
  async function commit(cmd: Command) {
    if (!view || updating.current || busy) return;
    if (loadError) {
      setError(loadError);
      return;
    }
    updating.current = true;
    setMutating(true);
    setError("");
    last.current?.abort();
    try {
      const data = await write(q, lang, cmd, view);
      updating.current = false;
      if (cmd.action !== "undo") prevQuery.current = q;
      setSel(noSelection);
      const next =
        cmd.action === "undo"
          ? prevQuery.current
          : cmd.action === "folder"
            ? { ...defaults, scope: data.newId! }
            : cmd.action === "create"
              ? { ...defaults, scope: data.created?.folder_id || "all" }
              : cmd.action === "removeFolder"
                ? { ...defaults }
                : q;
      if (data.created) {
        const row = data.created;
        const item = mapItem({ ...row, status: status(row), favorite: false, resumable: false });
        setStack([{ kind: "details", item }]);
      } else if (stack.length) close();
      rendered.current = "";
      goTop.current =
        cmd.action === "create" || cmd.action === "folder" || cmd.action === "removeFolder";
      setBusy(true);
      setQuery(next);
      reload((r) => r + 1);
      notify(result(cmd, data, view));
    } catch (e) {
      updating.current = false;
      const key = issue(e);
      if (key === "stale") {
        if (stack.length) close();
        setSel(noSelection);
        rendered.current = "";
        reload((r) => r + 1);
        notify({ key, negative: true });
      } else if (stack.length) setError(key);
      else notify({ key, negative: true });
    } finally {
      updating.current = false;
      setMutating(false);
    }
  }
  if (!view || loadError === "session" || (loadError && !layer))
    return (
      <div className="wait" aria-live="polite">
        <div className="loading-mark">LinkUp</div>
        {loadError && msg && !msg.negative && (
          <p role="status">{phrase(msg.key, msg.amount || 0)}</p>
        )}
        <p>{loadError ? t[loadError] : t.loading}</p>
        {loadError === "session" ? (
          <a href="/auth/login" className="button primary">
            {legacy.login}
          </a>
        ) : (
          loadError && (
            <button
              className="button primary"
              onClick={() => {
                rendered.current = "";
                reload((n) => n + 1);
              }}
            >
              <RotateCcw />
              {t.retry}
            </button>
          )
        )}
      </div>
    );
  const batch = batchOf(sel, view);
  const model: Model = {
    v: view,
    q,
    update,
    setScope,
    open,
    close,
    back,
    copy,
    commit,
    busy,
    mutating,
    error,
    clearError: () => setError(""),
    sel,
    setSel,
    batch,
  };
  return (
    <ModelContext.Provider value={model}>
      <div hidden={layer?.kind === "form"}>
        <div className="layout">
          <aside>
            <Side />
          </aside>
          <div className="library-content">
            <Headline />
            <Overview />
            <Toolbar />
            <List />
          </div>
        </div>
      </div>
      {layer?.kind === "form" ? (
        <Editor item={layer.item} guard={editorGuard} simulate={layer.simulate} />
      ) : layer?.kind === "import" ? (
        <Import
          close={close}
          reload={() => {
            setSel(noSelection);
            rendered.current = "";
            reload((r) => r + 1);
          }}
        />
      ) : layer ? (
        <Dialog panel={layer} nested={stack.length > 1}>
          {toast}
        </Dialog>
      ) : (
        toast
      )}
    </ModelContext.Provider>
  );
}
