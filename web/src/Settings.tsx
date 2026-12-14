import { useState, useEffect, type FormEvent } from "react";
import { api, failure, type Domain } from "./model";
import { Modal, Confirm, ErrorNote, Btn, Copy, Icon, useText } from "./ui";
import type { Label } from "./i18n";
type Result = {
  total_created: number;
  total_skipped: number;
  errors?: string[];
};
export function Import({
  close,
  reload,
}: {
  close: () => void;
  reload: () => void;
}) {
  const t = useText(),
    [busy, wait] = useState(false),
    [error, fail] = useState<Label>(),
    [result, set] = useState<Result>();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    wait(true);
    fail(undefined);
    try {
      set(
        await api<Result>(
          "links/bulk-import",
          "POST",
          new FormData(e.currentTarget),
        ),
      );
      reload();
    } catch (e) {
      fail(failure(e) === "failed" ? "badCsv" : failure(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title={t.importCsv} close={close} busy={busy}>
      {result ? (
        <div className="lu-stack">
          <p role="status">
            {t.added} · {result.total_created} &nbsp; {t.skipped} ·{" "}
            {result.total_skipped}
          </p>
          {result.errors?.map((msg, i) => (
            <p className="lu-error" key={i}>
              {t.row} {msg.match(/^Row (\d+)/)?.[1] ?? i + 2} ·{" "}
              {/already in use|reserved system/.test(msg)
                ? t.conflict
                : /slug/i.test(msg)
                  ? t.badAlias
                  : /URL|destination|protocol/i.test(msg)
                    ? t.invalid
                    : t.badCsv}
            </p>
          ))}
          <button className="lu-btn" onClick={close}>
            {t.close}
          </button>
        </div>
      ) : (
        <form className="lu-stack" onSubmit={submit}>
          <label>
            {t.csvInfo}
            <input type="file" required name="file" accept=".csv,text/csv" />
          </label>
          <ErrorNote error={error} />
          <button className="lu-btn lu-primary" disabled={busy}>
            {busy ? t.busy : t.importCsv}
          </button>
        </form>
      )}
    </Modal>
  );
}
type Key = {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at?: number;
};
type Hook = { id: string; url: string; events: string; is_active: boolean };
type Entry = { path: string; title: string; sub: string; revoke?: boolean };
export function Settings({ newKey }: { newKey: string }) {
  const t = useText(),
    [entries, set] = useState<Entry[]>([]),
    [secret, reveal] = useState(newKey),
    [busy, wait] = useState(false),
    [error, fail] = useState<Label>(),
    [del, ask] = useState<Entry>(),
    [csv, open] = useState(false);
  const [mode, theme] = useState(
    document.querySelector<HTMLElement>(".kn-theme [aria-pressed=true]")
      ?.dataset.knMode ?? document.documentElement.dataset.theme,
  );
  useEffect(() => {
    const listen = (e: Event) => theme((e as CustomEvent).detail);
    document.addEventListener("kc:appearance", listen);
    return () => document.removeEventListener("kc:appearance", listen);
  }, []);
  async function reload() {
    wait(true);
    fail(undefined);
    try {
      const [a, b, c] = await Promise.all([
        api<{ api_keys: Key[] }>("keys"),
        api<{ domains: Domain[] }>("domains"),
        api<{ webhooks: Hook[] }>("webhooks"),
      ]);
      set([
        ...(a.api_keys ?? []).map((k) => ({
          path: "keys/" + k.id,
          title: k.name,
          sub:
            k.key_prefix +
            "…" +
            (k.last_used_at
              ? " · " +
                new Date(k.last_used_at * 1000).toLocaleDateString(
                  document.documentElement.lang,
                )
              : ""),
          revoke: true,
        })),
        ...(b.domains ?? []).map((d) => ({
          path: "domains/" + d.id,
          title: d.domain,
          sub: d.is_verified ? "verified" : "waiting",
        })),
        ...(c.webhooks ?? []).map((w) => ({
          path: "webhooks/" + w.id,
          title: w.url,
          sub: w.events,
        })),
      ]);
    } catch (e) {
      fail(failure(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    reload();
  }, []);
  async function save(e: FormEvent<HTMLFormElement>, path: string) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    wait(true);
    fail(undefined);
    try {
      const body =
        path === "webhooks"
          ? {
              url: f.get("url"),
              secret: f.get("secret"),
              events: f.getAll("events"),
            }
          : Object.fromEntries(f);
      const r = await api<{ secret?: string }>(path, "POST", body);
      if (path === "keys" && r.secret) reveal(r.secret);
      form.reset();
      await reload();
    } catch (e) {
      fail(failure(e));
    } finally {
      wait(false);
    }
  }
  async function remove() {
    if (!del) return;
    wait(true);
    try {
      await api(del.path, "DELETE");
      ask(undefined);
      await reload();
    } catch (e) {
      fail(failure(e));
    } finally {
      wait(false);
    }
  }
  function list(prefix: string) {
    return entries
      .filter((e) => e.path.startsWith(prefix + "/"))
      .map((e) => (
        <div key={e.path} className="lu-between lu-entry">
          <div>
            <b>{e.title}</b>
            <p>
              {prefix === "domains"
                ? t[e.sub as "waiting" | "verified"]
                : e.sub}
            </p>
          </div>
          <Btn
            danger
            label={e.revoke ? t.revoke : t.delete}
            icon="trash"
            onClick={() => {
              fail(undefined);
              ask(e);
            }}
          />
        </div>
      ));
  }
  return (
    <>
      <div className="lu-heading">
        <h1>{t.settings}</h1>
        <a href="/" className="lu-text">
          <Icon name="arrow-left" />
          {t.links}
        </a>
      </div>
      {error && !del && (
        <div className="lu-row">
          <ErrorNote error={error} />
          <button className="lu-btn" onClick={reload}>
            {t.retry}
          </button>
        </div>
      )}
      <div className="lu-settings">
        <section className="lu-card lu-stack">
          <h2>
            <Icon name="palette" />
            {t.appearance}
          </h2>
          <div className="lu-seg">
            {(["light", "dark", "system"] as const).map((m) => (
              <button
                key={m}
                aria-pressed={mode === m}
                onClick={() =>
                  document.dispatchEvent(
                    new CustomEvent("kc:set-theme", { detail: m }),
                  )
                }
              >
                {t[m]}
              </button>
            ))}
          </div>
        </section>
        <section className="lu-card lu-stack">
          <h2>
            <Icon name="file" />
            {t.data}
          </h2>
          <div className="lu-row">
            <Btn
              show
              label={t.importCsv}
              icon="upload"
              onClick={() => open(true)}
            />
            <a className="lu-btn" href="/api/links/export">
              <Icon name="download" />
              {t.exportCsv}
            </a>
          </div>
        </section>
        {(["keys", "domains"] as const).map((path) => (
          <section className="lu-card lu-stack" key={path}>
            <h2>
              <Icon name={path === "keys" ? "key" : "globe"} />
              {t[path]}
            </h2>
            <form className="lu-stack" onSubmit={(e) => save(e, path)}>
              <label>
                {path === "keys" ? t.name : t.domain}
                <input
                  name={path === "keys" ? "name" : "domain"}
                  required
                  autoComplete="off"
                  placeholder={path === "keys" ? "CI" : "go.example.com"}
                />
              </label>
              <button disabled={busy} className="lu-btn lu-primary">
                {path === "keys" ? t.generate : t.register}
              </button>
            </form>
            {list(path)}
          </section>
        ))}
        <section className="lu-card lu-stack">
          <h2>
            <Icon name="webhook" />
            Webhooks
          </h2>
          <form className="lu-stack" onSubmit={(e) => save(e, "webhooks")}>
            <div className="lu-pair">
              <label>
                URL
                <input
                  name="url"
                  type="url"
                  required
                  placeholder="https://example.com/hooks"
                />
              </label>
              <label>
                {t.sign}
                <input
                  name="secret"
                  type="password"
                  autoComplete="new-password"
                  placeholder={t.optional}
                />
              </label>
            </div>
            <div className="lu-row">
              {["link.created", "link.self_destructed", "link.deleted"].map(
                (ev) => (
                  <label className="lu-check" key={ev}>
                    <input
                      type="checkbox"
                      defaultChecked
                      name="events"
                      value={ev}
                    />
                    {ev}
                  </label>
                ),
              )}
            </div>
            <button className="lu-btn lu-primary" disabled={busy}>
              {t.hooks}
            </button>
          </form>
          {list("webhooks")}
        </section>
      </div>
      {csv && <Import close={() => open(false)} reload={() => {}} />}
      {del && (
        <Confirm
          name={del.title}
          close={() => {
            ask(undefined);
            fail(undefined);
          }}
          label={del.revoke ? "revoke" : "delete"}
          busy={busy}
          action={remove}
          error={error}
        />
      )}
      {secret && (
        <Modal title={t.keys} close={() => reveal("")}>
          <div className="lu-stack">
            <p>{t.secret}</p>
            <code>{secret}</code>
            <Copy value={secret} show label="copyKey" />
          </div>
        </Modal>
      )}
    </>
  );
}
