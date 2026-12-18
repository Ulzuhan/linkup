import { useEffect, useState, useRef, type FormEvent } from "react";
import {
  Icon,
  Btn,
  Copy,
  Modal,
  Confirm,
  ErrorNote,
  shortURL,
  useText,
  cfg,
} from "./ui";
import { Destination, Editor, seconds } from "./Editor";
import {
  options,
  fields,
  api,
  workspace,
  status,
  failure,
  type Link,
  type Workspace,
  type Folder,
} from "./model";
import { LinkArt } from "./LinkArt";
import type { Label } from "./i18n";
import { Import } from "./Settings";
function QR({ link, close }: { link: Link; close: () => void }) {
  const t = useText(),
    url = shortURL(link),
    base = "/api/links/" + link.id + "/qr.";
  const params = new URLSearchParams({
    url,
    title: link.title || link.slug,
    from: "linkup",
  });
  return (
    <Modal title={t.qr} close={close}>
      <div className="lu-stack lu-center">
        <img width="242" height="242" src={base + "png"} alt={t.qr} />
        <code>{url}</code>
        <div className="lu-row">
          <Copy value={url} show />
          <a download className="lu-btn" href={base + "png"}>
            <Icon name="download" />
            PNG
          </a>
          <a download className="lu-btn" href={base + "svg"}>
            <Icon name="download" />
            SVG
          </a>
          {cfg.forge && (
            <a
              className="lu-btn lu-primary"
              target="_blank"
              rel="noreferrer"
              href={cfg.forge + "/new?" + params}
            >
              {t.design}
              <Icon name="external" />
            </a>
          )}
        </div>
      </div>
    </Modal>
  );
}
function Composer({
  data,
  created,
  qr,
}: {
  data: Workspace;
  created: (l: Link) => void;
  qr: (l: Link) => void;
}) {
  const t = useText(),
    [url, target] = useState(""),
    [alias, slug] = useState(""),
    [domain, host] = useState(""),
    [max, limit] = useState(""),
    [hours, expire] = useState(0),
    [date, setDate] = useState(""),
    [opts, configure] = useState(options()),
    [open, edit] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState<Label>(),
    [result, ready] = useState<string>();
  const link = data.links.find((l) => l.id === result);
  const extras = Object.keys(fields(opts)).length;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim() || busy) return;
    if (alias && !/^[a-zA-Z0-9_-]{2,64}$/.test(alias)) {
      fail("badAlias");
      return;
    }
    wait(true);
    fail(undefined);
    try {
      const body = {
        url: url.trim(),
        domain,
        custom_slug: alias,
        ...fields(opts),
        max_clicks: max ? Number(max) : undefined,
        expires_at: hours === -1 ? seconds(date) : undefined,
        expires_in_hours: hours > 0 ? hours : undefined,
      };
      const { link } = await api<{ link: Link }>("links", "POST", body);
      created(link);
      ready(link.id);
      target("");
      slug("");
      limit("");
      host("");
      expire(0);
      setDate("");
      configure(options());
    } catch (e) {
      fail(failure(e));
    } finally {
      wait(false);
    }
  }
  if (link)
    return (
      <section className="lu-card lu-composer lu-done">
        <LinkArt />
        <div className="lu-stack lu-center" role="status">
          <h2>{t.created}</h2>
          <code>{shortURL(link)}</code>
          <p>{link.target_url}</p>
          <div className="lu-row">
            <Copy value={shortURL(link)} show />
            <Btn icon="qr" show label={t.qr} onClick={() => qr(link)} />
            <button
              className="lu-btn lu-primary"
              onClick={() => ready(undefined)}
            >
              <Icon name="plus" />
              {t.newLink}
            </button>
          </div>
        </div>
      </section>
    );
  return (
    <>
      <form
        className="lu-grid"
        onSubmit={submit}
        id="create-link-form"
        autoComplete="off"
      >
        <div className="lu-card lu-composer">
          <LinkArt />
          <div className="lu-stack lu-create">
            <Destination
              creating
              value={url}
              change={(v) => {
                fail(undefined);
                target(v);
              }}
            />
            <label htmlFor="slug">
              {t.alias} <small>({t.optional})</small>
            </label>
            <div className="lu-input lu-alias">
              {data.domains.length ? (
                <select
                  aria-label={t.domain}
                  value={domain}
                  onChange={(e) => host(e.target.value)}
                >
                  <option value="">{cfg.domain}</option>
                  {data.domains.map((d) => (
                    <option key={d.id} value={d.domain}>
                      {d.domain}
                    </option>
                  ))}
                </select>
              ) : (
                <code>{cfg.domain}</code>
              )}
              <span>/</span>
              <input
                id="slug"
                maxLength={64}
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t.auto}
                value={alias}
                onChange={(e) => {
                  fail(undefined);
                  slug(e.target.value);
                }}
              />
            </div>
          </div>
        </div>
        <aside className="lu-card lu-stack lu-options">
          <h2>
            <Icon name="sliders" />
            {t.options}
          </h2>
          <div>
            <span className="lu-label">
              <Icon name="hourglass" />
              {t.expiry}
            </span>
            <div className="lu-seg" role="group" aria-label={t.expiry}>
              {[0, 24, 168, 720, -1].map((h) => (
                <button
                  type="button"
                  key={h}
                  aria-pressed={hours === h}
                  onClick={() => expire(h)}
                >
                  {h === 0
                    ? t.never
                    : h === -1
                      ? t.custom
                      : h === 24
                        ? "24 h"
                        : h / 24 + " " + t.day}
                </button>
              ))}
            </div>
            {hours === -1 && (
              <input
                aria-label={t.custom}
                required
                type="datetime-local"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            )}
          </div>
          <label>
            <span className="lu-label">
              <Icon name="click" />
              {t.clickLimit}
            </span>
            <input
              type="number"
              min="1"
              aria-describedby={Number(max) > 0 ? "new-limit-hint" : undefined}
              max="2147483647"
              inputMode="numeric"
              value={max}
              placeholder={t.none}
              onChange={(e) => limit(e.target.value)}
            />
          </label>
          {Number(max) > 0 && (
            <p id="new-limit-hint" className="lu-sm">
              {t.clickHint}
            </p>
          )}
          <button
            type="button"
            className="lu-advanced"
            onClick={() => edit(true)}
          >
            <Icon name="settings" />
            {t.advanced}
            {!!extras && <b className="lu-count">{extras}</b>}
            <Icon name="arrow-right" />
          </button>
          <ErrorNote error={error} />
          <button className="lu-btn lu-primary" disabled={busy || !url.trim()}>
            <Icon name="link" />
            {busy ? t.busy : t.create}
          </button>
        </aside>
      </form>
      {open && (
        <Editor
          folders={data.folders}
          initial={opts}
          close={() => edit(false)}
          apply={(o) => {
            configure(o);
            edit(false);
          }}
        />
      )}
    </>
  );
}
function Folders({
  data,
  close,
  reload,
}: {
  data: Folder[];
  close: () => void;
  reload: () => void;
}) {
  const [id, choose] = useState(""),
    [name, set] = useState(""),
    [color, paint] = useState("#06b6d4"),
    [busy, wait] = useState(false),
    [error, fail] = useState<Label>(),
    [remove, ask] = useState<Folder>();
  const t = useText();
  function select(f?: Folder) {
    choose(f?.id || "");
    set(f?.name || "");
    paint(f?.color || "#06b6d4");
  }
  async function submit(del?: Folder) {
    wait(true);
    fail(undefined);
    try {
      if (del) await api("folders/" + del.id, "DELETE");
      else
        await api(id ? "folders/" + id : "folders", id ? "PATCH" : "POST", {
          name: name.trim(),
          color,
        });
      select();
      ask(undefined);
      reload();
    } catch (e) {
      fail(failure(e));
    } finally {
      wait(false);
    }
  }
  if (remove)
    return (
      <Confirm
        name={remove.name}
        note="keep"
        close={() => ask(undefined)}
        action={() => submit(remove)}
        busy={busy}
        error={error}
      />
    );
  return (
    <Modal title={t.manage} close={close} busy={busy}>
      <div className="lu-stack">
        {data.map((f) => (
          <div key={f.id} className="lu-row">
            <Icon name="folder" />
            <b>{f.name}</b>
            <Btn
              icon="edit"
              label={t.rename + " · " + f.name}
              onClick={() => select(f)}
            />
            <Btn
              danger
              icon="trash"
              label={t.delete + " · " + f.name}
              onClick={() => ask(f)}
            />
          </div>
        ))}
        <form
          className="lu-stack"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="lu-row">
            <label>
              {t.name}
              <input
                required
                maxLength={60}
                value={name}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            <label>
              {t.color}
              <input
                type="color"
                value={color}
                onChange={(e) => paint(e.target.value)}
              />
            </label>
          </div>
          <ErrorNote error={error} />
          <button className="lu-btn lu-primary" disabled={!name.trim() || busy}>
            {id ? t.save : t.add}
          </button>
        </form>
      </div>
    </Modal>
  );
}
const query = new URLSearchParams(location.search);
const blank = { links: [], domains: [], folders: [] };
export function Dashboard() {
  const t = useText(),
    [data, update] = useState<Workspace>(blank),
    [loading, load] = useState(true),
    [busy, wait] = useState(false),
    [error, fail] = useState<Label>(),
    [dialogErr, problem] = useState<Label>();
  const [filter, search] = useState(
      query.get("tag") ? "#" + query.get("tag") : "",
    ),
    [folder, select] = useState(query.get("folder") ?? ""),
    [state, choose] = useState(""),
    [order, sort] = useState("recent"),
    [count, show] = useState(25);
  const [dialog, open] = useState<
      "folders" | "import" | "edit" | "delete" | "qr"
    >(),
    [selected, pick] = useState<Link>(),
    [now, tick] = useState(Date.now() / 1000);
  const controller = useRef<AbortController | null>(null);
  function refresh() {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    load(true);
    fail(undefined);
    workspace(c.signal)
      .then((v) => {
        if (!c.signal.aborted) {
          update(v);
          select((f) => (v.folders.some((x) => x.id === f) ? f : ""));
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(failure(e));
      })
      .finally(() => {
        if (!c.signal.aborted) load(false);
      });
  }
  useEffect(() => {
    refresh();
    const id = setInterval(() => tick(Date.now() / 1000), 15000);
    return () => {
      controller.current?.abort();
      clearInterval(id);
    };
  }, []);
  const links = data.links
    .filter(
      (l) =>
        (!folder || l.folder_id === folder) &&
        (!state || state === status(l, now)) &&
        [
          shortURL(l),
          l.target_url,
          l.title,
          ...(l.tags || []).map((s) => "#" + s),
        ]
          .join(" ")
          .toLowerCase()
          .includes(filter.trim().toLowerCase()),
    )
    .sort((a, b) =>
      order === "recent"
        ? b.created_at - a.created_at
        : b.click_count - a.click_count,
    );
  const close = () => {
    open(undefined);
    problem(undefined);
  };
  function setLink(link: Link, action: "edit" | "qr" | "delete") {
    pick(link);
    open(action);
  }
  function changed(l: Link) {
    controller.current?.abort();
    load(false);
    update((d) => ({
      ...d,
      links: [l, ...d.links.filter((v) => v.id !== l.id)],
    }));
    close();
  }
  function reset() {
    search("");
    choose("");
    select("");
    sort("recent");
    show(25);
  }
  useEffect(() => {
    const u = new URL(location.href);
    if (folder) u.searchParams.set("folder", folder);
    else u.searchParams.delete("folder");
    if (filter.startsWith("#")) u.searchParams.set("tag", filter.slice(1));
    else u.searchParams.delete("tag");
    history.replaceState(null, "", u);
  }, [folder, filter]);
  async function mutate(l: Link, remove = false) {
    wait(true);
    fail(undefined);
    problem(undefined);
    try {
      if (remove) {
        await api("links/" + l.id, "DELETE");
        update((d) => ({ ...d, links: d.links.filter((v) => v.id !== l.id) }));
        close();
      } else
        changed(
          await api<Link>("links/" + l.id, "PATCH", {
            is_active: !l.is_active,
          }),
        );
    } catch (e) {
      (remove ? problem : fail)(failure(e));
    } finally {
      wait(false);
    }
  }
  const locale = document.documentElement.lang;
  const fmt = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const num = new Intl.NumberFormat(locale);
  return (
    <>
      <div className="lu-heading">
        <div>
          <h1>{t.heading}</h1>
          <p>{t.subtitle}</p>
        </div>
        <div className="lu-row">
          <Btn
            icon="upload"
            show
            label={t.importCsv}
            onClick={() => open("import")}
          />
          <a
            className="lu-btn lu-iconbtn"
            aria-label={t.settings}
            title={t.settings}
            href="/settings"
          >
            <Icon name="settings" />
          </a>
        </div>
      </div>
      <Composer
        data={data}
        created={(l) => {
          reset();
          changed(l);
        }}
        qr={(l) => setLink(l, "qr")}
      />
      <section className="lu-list">
        <div className="lu-between">
          <h2>
            {t.links}
            <span className="lu-count">{links.length}</span>
          </h2>
          <div className="lu-row">
            <span className="lu-sm">
              <Icon name="click" />
              {t.total} ·{" "}
              {num.format(links.reduce((n, x) => n + x.click_count, 0))}
            </span>
            <Btn
              icon="refresh"
              label={t.refresh}
              disabled={loading || busy}
              onClick={refresh}
            />
          </div>
        </div>
        <div className="lu-tools" role="group" aria-label={t.filters}>
          <div className="lu-input">
            <Icon name="search" />
            <input
              type="search"
              placeholder={t.search}
              aria-label={t.search}
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            {filter && (
              <Btn label={t.clear} icon="x" onClick={() => search("")} />
            )}
          </div>
          <select
            aria-label={t.folder}
            value={folder}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t.folders}</option>
            {data.folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <select
            aria-label={t.state}
            value={state}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{t.all}</option>
            {(["active", "paused", "expired", "spent"] as const).map((k) => (
              <option value={k} key={k}>
                {t[k]}
              </option>
            ))}
          </select>
          <select
            aria-label={t.sort}
            value={order}
            onChange={(e) => sort(e.target.value)}
          >
            <option value="recent">{t.recent}</option>
            <option value="popular">{t.popular}</option>
          </select>
          <Btn icon="folder" label={t.manage} onClick={() => open("folders")} />
        </div>
        {error && (
          <div className="lu-row">
            <ErrorNote error={error} />
            <button className="lu-btn" onClick={refresh}>
              {t.retry}
            </button>
          </div>
        )}
        <div className="lu-table" aria-busy={loading}>
          <div className="lu-tr lu-th">
            {[t.short, t.clicks, t.expiry, t.state, t.actions].map((k) => (
              <span key={k}>{k}</span>
            ))}
          </div>
          {links.slice(0, count).map((l) => {
            const s = status(l, now),
              url = shortURL(l),
              action = l.is_active ? t.pause : t.resume;
            return (
              <article key={l.id} className="lu-tr">
                <div className="lu-item">
                  <span className="lu-tile">
                    <Icon name={l.has_pin ? "lock" : "link"} />
                  </span>
                  <div>
                    <a
                      className="lu-slug"
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      title={url}
                    >
                      {url.replace(/^https?:\/\//, "")}
                    </a>
                    <p title={l.target_url}>
                      {l.title !== l.slug && l.title ? l.title + " · " : ""}
                      {l.target_url}
                    </p>
                  </div>
                </div>
                <span
                  className="lu-clicks"
                  title={
                    l.last_clicked_at
                      ? t.last +
                        " · " +
                        new Date(l.last_clicked_at * 1000).toLocaleString(
                          locale,
                        )
                      : undefined
                  }
                >
                  <Icon name="click" />
                  {num.format(l.click_count)}
                  {l.max_clicks ? " / " + num.format(l.max_clicks) : ""}
                </span>
                <span
                  className="lu-date"
                  title={
                    l.expires_at
                      ? new Date(l.expires_at * 1000).toLocaleString(locale)
                      : undefined
                  }
                >
                  {l.expires_at ? fmt.format(l.expires_at * 1000) : t.never}
                </span>
                <span className={"lu-status lu-" + s}>{t[s]}</span>
                <div className="lu-actions">
                  <Copy value={url} />
                  <Btn
                    icon="qr"
                    label={t.qr}
                    onClick={() => setLink(l, "qr")}
                  />
                  <a
                    className="lu-btn lu-iconbtn"
                    aria-label={t.preview}
                    title={t.preview}
                    href={shortURL(l, true)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Icon name="eye" />
                  </a>
                  <Btn
                    icon="edit"
                    label={t.edit}
                    onClick={() => setLink(l, "edit")}
                  />
                  <Btn
                    icon={l.is_active ? "pause" : "arrow-right"}
                    label={action}
                    disabled={busy || loading}
                    onClick={() => mutate(l)}
                  />
                  <Btn
                    icon="trash"
                    danger
                    label={t.delete}
                    onClick={() => setLink(l, "delete")}
                  />
                </div>
              </article>
            );
          })}
          {links.length === 0 && (
            <div className="lu-empty" role="status">
              {loading ? (
                t.loading
              ) : data.links.length ? (
                <>
                  {t.noResults}
                  <button className="lu-text" onClick={reset}>
                    {t.clear}
                  </button>
                </>
              ) : error ? (
                t.failed
              ) : (
                t.empty
              )}
            </div>
          )}
        </div>
        {links.length > count && (
          <button className="lu-btn" onClick={() => show(count + 25)}>
            {t.more}
          </button>
        )}
      </section>
      {dialog === "folders" && (
        <Folders data={data.folders} close={close} reload={refresh} />
      )}
      {dialog === "import" && <Import close={close} reload={refresh} />}
      {dialog === "qr" && selected && <QR link={selected} close={close} />}
      {dialog === "edit" && selected && (
        <Editor
          initial={options(selected)}
          link={selected}
          folders={data.folders}
          close={close}
          saved={changed}
        />
      )}
      {dialog === "delete" && selected && (
        <Confirm
          name={"/" + selected.slug}
          close={close}
          busy={busy}
          error={dialogErr}
          action={() => mutate(selected, true)}
        />
      )}
    </>
  );
}
