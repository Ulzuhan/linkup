import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Clock3,
  Code2,
  Copy as CopyIcon,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Webhook,
} from "lucide-react";
import { api, failure } from "../model";
import { ErrorNote, Modal, useText } from "../ui";
import type { Lang } from "../i18n";
import { words } from "./connections-i18n";

type APIKey = {
  id: string;
  name: string;
  key_prefix: string;
  created_at: number;
  last_used_at?: number;
};
const eventLabels = {
  "link.created": "createdEvent",
  "link.expired": "expiredEvent",
  "link.self_destructed": "spentEvent",
  "link.deleted": "deletedEvent",
} as const;
type EventName = keyof typeof eventLabels;
type Hook = {
  id: string;
  url: string;
  events: string;
  compact: boolean;
  is_active: boolean;
  created_at: number;
  delivery?: { at: number; status: number; attempts: number; event: string };
};
type Row = APIKey | Hook;
type Action =
  | { kind: "new" }
  | { kind: "revoke"; key: APIKey }
  | { kind: "edit" | "delete" | "rotate"; hook: Hook }
  | { kind: "secret"; key: string };
type Props = { lang: Lang; section: "api" | "webhooks" };
type Words = ReturnType<typeof words>;
const events = Object.keys(eventLabels) as EventName[];
function subscribed(hook: Hook) {
  if (!hook.events || hook.events === "*") return events;
  const used = hook.events.split(",").map((e) => e.trim());
  return events.filter((key) => used.includes(key));
}
function host(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return "—";
  }
}
function prettyDate(value: number, lang: Lang, time = false) {
  return new Intl.DateTimeFormat(lang, {
    dateStyle: "medium",
    timeStyle: time ? "short" : undefined,
  }).format(new Date(value * 1000));
}
function sample(name: EventName) {
  return JSON.stringify(
    {
      event: name,
      timestamp: 1893456000,
      data: { id: "28d4…", slug: "atlas", click_count: name === "link.created" ? 0 : 25 },
    },
    null,
    2,
  );
}

function Example({ section, lang }: Props) {
  const t = words(lang),
    c = useText();
  const [selected, pick] = useState<EventName>("link.created");
  const [copied, change] = useState<"copied" | "manual">();
  const keys = section === "api";
  const value = keys
    ? `curl "${location.origin}/api/library?size=25" \\
  -H "Authorization: Bearer $LINKUP_API_KEY"`
    : sample(selected);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => change(undefined), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <details className="st-help code-help">
      <summary>
        <Code2 size={18} />
        {keys ? t.apiExample : t.preview}
        <ChevronRight size={16} />
      </summary>
      <p>{keys ? t.apiHint : t.exampleHint}</p>
      {!keys && (
        <select
          aria-label={t.events}
          value={selected}
          onChange={(e) => {
            pick(e.target.value as EventName);
            change(undefined);
          }}
        >
          {events.map((ev) => (
            <option key={ev}>{ev}</option>
          ))}
        </select>
      )}
      <div className="st-code">
        <header>
          <span>{keys ? "cURL" : "JSON · " + t.compact}</span>
          <button
            type="button"
            className="st-link"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(value);
                change("copied");
              } catch {
                change("manual");
              }
            }}
          >
            {copied === "copied" ? <Check size={14} /> : <CopyIcon size={14} />}
            <span role="status">{copied ? c[copied] : t.copy}</span>
          </button>
        </header>
        <pre>
          <code>{value}</code>
        </pre>
      </div>
      {keys ? (
        <>
          <h3>{t.seeAPI}</h3>
          <dl className="st-endpoints">
            {(
              [
                ["GET", "library", "read"],
                ["POST", "links", "create"],
                ["PATCH", "links/{id}", "update"],
                ["GET", "links/export?scope=mine&format=portable", "csv"],
                ["GET", "webhooks?scope=mine", "hooks"],
              ] as const
            ).map(([method, url, key]) => (
              <div key={url}>
                <dt>
                  <b>{method}</b> /api/{url}
                </dt>
                <dd>{t[key]}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <>
          <p>{t.confirmHint}</p>
          <p>{t.deliveryHint}</p>
        </>
      )}
    </details>
  );
}

function OneTimeKey({
  value,
  title,
  t,
  close,
}: {
  value: string;
  title: string;
  t: Words;
  close: () => void;
}) {
  const c = useText();
  const field = useRef<HTMLTextAreaElement>(null);
  const [notice, say] = useState<"manual" | "copied">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      say("copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      say("manual");
    }
  }
  return (
    <div className="integration-form">
      <p className="st-callout">
        <LockKeyhole size={18} />
        {t.secretHint}
      </p>
      <textarea
        ref={field}
        aria-label={title}
        autoComplete="off"
        value={value}
        spellCheck="false"
        dir="ltr"
        rows={3}
        readOnly
        onFocus={(e) => e.currentTarget.select()}
      />
      {notice && (
        <p className="st-note" role="status">
          {c[notice]}
        </p>
      )}
      <div className="st-end">
        <button type="button" className="st-btn" onClick={copy}>
          {notice === "copied" ? <Check size={16} /> : <CopyIcon size={16} />}
          {c.copyKey}
        </button>
        <button type="button" className="st-btn primary" onClick={close}>
          {t.gotIt}
        </button>
      </div>
    </div>
  );
}
function HookForm({
  hook,
  t,
  busy,
  save,
}: {
  hook?: Hook;
  t: Words;
  busy: boolean;
  save: (data: unknown) => void;
}) {
  const c = useText();
  const [url, setURL] = useState(""),
    [compact, minimize] = useState(hook?.compact ?? true);
  const [enabled, select] = useState<EventName[]>(hook ? subscribed(hook) : ["link.created"]);
  const [badURL, invalid] = useState(false);
  function submit() {
    if (!enabled.length) return;
    if (!hook) {
      try {
        const endpoint = new URL(url.trim());
        if (
          endpoint.protocol !== "https:" ||
          endpoint.username ||
          endpoint.password ||
          endpoint.hash
        )
          throw Error();
      } catch {
        invalid(true);
        return;
      }
    }
    save({ events: enabled, compact, ...(!hook ? { url: url.trim() } : {}) });
  }
  return (
    <form
      className="integration-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {hook ? (
        <div className="endpoint-mask">
          <Webhook size={17} />
          {host(hook.url)}
        </div>
      ) : (
        <>
          <label>
            {t.endpoint}
            <input
              name="url"
              type="url"
              autoFocus
              dir="ltr"
              autoComplete="off"
              spellCheck="false"
              autoCapitalize="off"
              maxLength={2048}
              placeholder="https://hooks.example.org/linkup"
              value={url}
              required
              onChange={(e) => {
                setURL(e.target.value);
                invalid(false);
              }}
            />
          </label>
          {badURL ? (
            <p role="alert" className="st-alert">
              {t.invalid}
            </p>
          ) : (
            <p className="st-note">{t.endpointHint}</p>
          )}
        </>
      )}
      <fieldset>
        <legend>{t.events}</legend>
        <div className="events-grid">
          {events.map((name) => (
            <label className="st-check" key={name}>
              <input
                type="checkbox"
                name="events"
                value={name}
                checked={enabled.includes(name)}
                onChange={(e) =>
                  select(e.target.checked ? [...enabled, name] : enabled.filter((v) => v !== name))
                }
              />
              {t[eventLabels[name]]}
            </label>
          ))}
        </div>
        {!enabled.length && (
          <p className="st-alert" role="alert">
            {t.missing}
          </p>
        )}
      </fieldset>
      <label className="st-check">
        <input
          type="checkbox"
          name="compact"
          checked={compact}
          onChange={(e) => minimize(e.target.checked)}
        />
        {t.compact}
      </label>
      <p className={compact ? "st-note" : "st-alert"}>
        {compact ? <ShieldCheck size={16} /> : <TriangleAlert size={16} />}
        {compact ? t.minimal : t.full}
      </p>
      <button className="st-btn primary" disabled={busy || !enabled.length}>
        {busy ? c.busy : hook ? c.save : t.addHook}
      </button>
    </form>
  );
}

function HookRow({
  hook,
  lang,
  busy,
  open,
  toggle,
}: {
  hook: Hook;
  lang: Lang;
  busy: boolean;
  open: (action: Action) => void;
  toggle: () => void;
}) {
  const t = words(lang),
    c = useText(),
    delivery = hook.delivery;
  const [visible, reveal] = useState(false);
  const ok = delivery && delivery.status >= 200 && delivery.status < 300;
  return (
    <article className="hook-row">
      <div className="st-resource">
        <span className="st-tile">
          <Webhook size={20} />
        </span>
        <div className="st-resource-body">
          <div>
            <h3>{host(hook.url)}</h3>
            <span className={"st-tag" + (hook.is_active ? " positive" : "")}>
              {hook.is_active ? t.enabled : t.paused}
            </span>
          </div>
          <div className="hook-meta">
            {hook.compact ? t.compact : t.complete} · {t.created}{" "}
            {prettyDate(hook.created_at, lang)}
          </div>
        </div>
        <button className="st-btn" onClick={() => open({ kind: "edit", hook })} disabled={busy}>
          <Settings2 size={16} />
          {t.manage}
        </button>
      </div>
      <div className="event-list">
        {subscribed(hook).map((e) => (
          <span className="st-tag" key={e}>
            {t[eventLabels[e]]}
          </span>
        ))}
      </div>
      <div className="st-delivery">
        <Clock3 size={15} />
        {delivery ? (
          <div>
            <span>{t.lastDelivery} · </span>
            <strong className={ok ? "good" : "bad"}>
              {delivery.status ? "HTTP " + delivery.status : t.failedDelivery}
            </strong>
            {" · "}
            {prettyDate(delivery.at, lang, true)} · {t.attempts} {delivery.attempts}
          </div>
        ) : (
          t.noDelivery
        )}
      </div>
      <details
        className="st-help hook-actions"
        onToggle={(e) => {
          if (!e.currentTarget.open) reveal(false);
        }}
      >
        <summary>
          <ChevronRight size={15} />
          {t.details}
        </summary>
        <div>
          <button className="st-link" aria-expanded={visible} onClick={() => reveal(!visible)}>
            {visible ? <EyeOff size={15} /> : <Eye size={15} />}
            {visible ? t.hide : t.show}
          </button>
          <button className="st-link" disabled={busy} onClick={toggle}>
            {hook.is_active ? <Pause size={15} /> : <Play size={15} />}
            {hook.is_active ? c.pause : c.resume}
          </button>
          <button
            className="st-link"
            disabled={busy}
            onClick={() => open({ kind: "rotate", hook })}
          >
            <RefreshCw size={15} />
            {t.rotate}
          </button>
          <button
            className="st-link danger"
            disabled={busy}
            onClick={() => open({ kind: "delete", hook })}
          >
            <Trash2 size={15} />
            {c.delete}
          </button>
        </div>
        {visible && <code className="revealed-url">{hook.url}</code>}
      </details>
    </article>
  );
}

export function Connections({ lang, section }: Props) {
  const t = words(lang),
    c = useText(),
    keys = section === "api";
  const [rows, list] = useState<Row[]>();
  const [loading, load] = useState(true),
    [attempt, retry] = useState(0);
  const [action, setAction] = useState<Action>();
  const [busy, wait] = useState(false),
    [name, rename] = useState("");
  const [error, fail] = useState<ReturnType<typeof failure> | "recheck">();
  const [saved, show] = useState(false);
  const path = keys ? "keys" : "webhooks";
  const Glyph = keys ? KeyRound : Webhook;
  const create = keys ? t.newKey : t.newHook;
  function open(next?: Action) {
    fail(undefined);
    setAction(next);
    rename("");
    show(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    load(true);
    api<{ api_keys?: APIKey[]; webhooks?: Hook[] }>(
      path + "?scope=mine",
      "GET",
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) list((keys ? data.api_keys : data.webhooks) ?? []);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(failure(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) load(false);
      });
    return () => controller.abort();
  }, [attempt, path, keys]);
  useEffect(() => {
    const clear = () => {
      setAction(undefined);
      rename("");
      list(undefined);
      retry((n) => n + 1);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) clear();
    };
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => show(false), 3400);
    return () => clearTimeout(timer);
  }, [saved]);
  async function mutate(method: "POST" | "PATCH" | "DELETE", id = "", data?: unknown) {
    if (busy) return;
    wait(true);
    fail(undefined);
    try {
      const res = await api<{ secret?: string; signing_secret?: string }>(
        path + (id ? "/" + encodeURIComponent(id) : "") + "?scope=mine",
        method,
        data,
      );
      const secret = res.secret || res.signing_secret;
      open(secret ? { kind: "secret", key: secret } : undefined);
      show(!secret);
      retry((a) => a + 1);
    } catch (e) {
      const code = failure(e);
      fail(code === "failed" ? "recheck" : code);
    } finally {
      wait(false);
    }
  }
  function refresh() {
    open();
    retry((n) => n + 1);
  }
  const errorNote =
    error === "recheck" || error === "invalid" ? (
      <div className="st-alert" role="alert">
        <TriangleAlert size={16} />
        {error === "invalid" ? t.invalid : t.recheck}
        {error === "recheck" && (
          <button className="st-link" onClick={refresh}>
            {c.refresh}
          </button>
        )}
      </div>
    ) : (
      <ErrorNote error={error} />
    );
  const add = (
    <button
      type="button"
      className="st-btn primary"
      disabled={busy || loading}
      onClick={() => open({ kind: "new" })}
    >
      <Plus size={18} />
      {create}
    </button>
  );
  let title = "",
    body: ReactNode = null;
  if (action) {
    switch (action.kind) {
      case "new":
        title = create;
        body = keys ? (
          <form
            className="integration-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) mutate("POST", "", { name: name.trim() });
            }}
          >
            <label>
              {t.keyName}
              <input
                autoFocus
                name="name"
                value={name}
                onChange={(e) => rename(e.target.value)}
                required
                maxLength={100}
                autoComplete="off"
                placeholder={t.nameHint}
              />
            </label>
            <p className="st-note">
              <LockKeyhole size={17} />
              {t.access}
            </p>
            <button className="st-btn primary" disabled={busy || !name.trim()}>
              {busy ? c.busy : t.addKey}
            </button>
          </form>
        ) : (
          <HookForm t={t} busy={busy} save={(body) => mutate("POST", "", body)} />
        );
        break;
      case "edit":
        title = t.edit;
        body = (
          <HookForm
            t={t}
            busy={busy}
            hook={action.hook}
            save={(body) => mutate("PATCH", action.hook.id, body)}
          />
        );
        break;
      case "secret":
        title = keys ? c.keys : t.signing;
        body = <OneTimeKey value={action.key} title={title} t={t} close={() => open()} />;
        break;
      default: {
        const revoke = action.kind === "revoke",
          rotate = action.kind === "rotate";
        const id = revoke ? action.key.id : action.hook.id;
        title = revoke ? t.revokeTitle : rotate ? t.rotateTitle : t.deleteTitle;
        body = (
          <div className="integration-form">
            <strong>{revoke ? action.key.name : host(action.hook.url)}</strong>
            <p>{revoke ? t.revokeHint : rotate ? t.rotateHint : t.deleteHint}</p>
            <div className="st-end">
              <button
                type="button"
                className="st-btn"
                autoFocus
                disabled={busy}
                onClick={() => open()}
              >
                <ArrowLeft size={15} />
                {c.cancel}
              </button>
              <button
                type="button"
                className={"st-btn " + (rotate ? "primary" : "danger")}
                disabled={busy}
                onClick={() =>
                  rotate ? mutate("PATCH", id, { rotate: true }) : mutate("DELETE", id)
                }
              >
                {revoke ? c.revoke : rotate ? t.rotate : c.delete}
              </button>
            </div>
          </div>
        );
      }
    }
  }
  return (
    <>
      {!action && error && (
        <div className="st-end">
          {errorNote}
          {error !== "recheck" && (
            <button className="st-btn" onClick={refresh}>
              {c.retry}
            </button>
          )}
        </div>
      )}
      {saved && (
        <p role="status" className="st-note good">
          <Check size={16} />
          {c.saved}
        </p>
      )}
      <section className="st-panel resources">
        {rows && rows.length > 0 ? (
          <>
            <div className="st-between">
              <h2>
                <Glyph />
                {keys ? c.keys : "Webhooks"} <span className="st-num">{rows.length}</span>
              </h2>
              <div className="st-action-row">
                <button
                  type="button"
                  aria-label={c.refresh}
                  title={c.refresh}
                  disabled={busy || loading}
                  className="st-icon"
                  onClick={refresh}
                >
                  <RefreshCw size={16} className={loading ? "st-spin" : ""} />
                </button>
                {add}
              </div>
            </div>
            {rows.map((item) =>
              "url" in item ? (
                <HookRow
                  key={item.id}
                  hook={item}
                  lang={lang}
                  open={open}
                  busy={busy}
                  toggle={() => mutate("PATCH", item.id, { is_active: !item.is_active })}
                />
              ) : (
                <article className="st-resource" key={item.id}>
                  <span className="st-tile">
                    <KeyRound size={19} />
                  </span>
                  <div className="st-resource-body">
                    <div>
                      <h3>{item.name}</h3>
                      <code>{item.key_prefix}</code>
                    </div>
                    <p>
                      {t.created} {prettyDate(item.created_at, lang)} <span>·</span>{" "}
                      {item.last_used_at
                        ? t.used + " " + prettyDate(item.last_used_at, lang)
                        : t.never}
                    </p>
                  </div>
                  <button
                    className="st-btn danger"
                    disabled={busy}
                    onClick={() => open({ kind: "revoke", key: item })}
                  >
                    {c.revoke}
                  </button>
                </article>
              ),
            )}
          </>
        ) : loading ? (
          <p role="status">{c.loading}</p>
        ) : (
          !error && (
            <div className="st-blank">
              <span className="st-tile">
                <Glyph size={30} />
              </span>
              <h2>{keys ? t.emptyKeys : t.emptyHooks}</h2>
              <p>{keys ? t.keyUse : t.hookUse}</p>
              {add}
            </div>
          )
        )}
      </section>
      <Example lang={lang} section={section} />
      {action && (
        <Modal title={title} close={() => open()} busy={busy} key={action.kind}>
          {body}
          {errorNote}
        </Modal>
      )}
    </>
  );
}
