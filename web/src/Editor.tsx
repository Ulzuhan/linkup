import { useI18n, useLibrary, linkedFolder, type Link as Item } from "./library/model";
import { ChevronDown } from "lucide-react";
import { useId, useEffect, useState, type FormEvent } from "react";
import {
  api,
  fields,
  validate,
  failure,
  type Options,
  type Domain,
  options,
  type Clean,
} from "./model";
import { Btn, Icon, Cleaned, ErrorNote, useText, cfg } from "./ui";
import type { Label } from "./i18n";

function Destination({
  creating = false,
  value,
  change,
}: {
  creating?: boolean;
  value: string;
  change: (v: string) => void;
}) {
  const id = useId(),
    [check, set] = useState<{ input: string; result?: Clean; error?: Label }>({
      input: "",
    });
  const t = useText(),
    url = value.trim();
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    const id = setTimeout(() => {
      api<Clean>("clean-preview", "POST", { url }, abort.signal)
        .then((result) => set({ input: url, result }))
        .catch((e) => {
          if (!abort.signal.aborted) set({ input: url, error: failure(e) });
        });
    }, 320);
    return () => {
      clearTimeout(id);
      abort.abort();
    };
  }, [url]);
  return (
    <>
      <label htmlFor={id}>{t.dest}</label>
      <div className="lu-input">
        <Icon name="link" />
        <input
          required
          data-initial
          name="dest"
          inputMode="url"
          dir="ltr"
          id={id}
          placeholder="https://example.com/…"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
        {value && (
          <Btn
            icon="x"
            label={t.close}
            onClick={() => {
              change("");
              document.getElementById(id)?.focus();
            }}
          />
        )}
      </div>
      {url &&
        (check.input !== url ? (
          <p className="lu-sm">{t.cleaning}</p>
        ) : check.result ? (
          <>
            <Cleaned data={check.result} />
            {creating && !!check.result.stripped_params?.length && (
              <div className="lu-sm lu-retention">
                <span>{t.originalHint}</span>
                <button
                  type="button"
                  className="lu-text"
                  onClick={() => {
                    if (!check.result) return;
                    change(check.result.clean_url);
                    document.getElementById(id)?.focus();
                  }}
                >
                  {t.useClean}
                </button>
              </div>
            )}
          </>
        ) : (
          <ErrorNote error={check.error} />
        ))}
    </>
  );
}
function dateInput(timestamp?: number) {
  if (!timestamp) return "";
  const d = new Date(timestamp * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function seconds(str: string) {
  const v = Math.floor(new Date(str).getTime() / 1000);
  if (!v || v <= Date.now() / 1000) throw new Error("badDate");
  return v;
}
export function Editor({ item }: { item?: Item }) {
  const { v, q, back, mutating, commit } = useLibrary();
  const { t: copy } = useI18n();
  const link = item?.raw;
  const t = useText();
  const [o, set] = useState(() => ({
    ...options(link),
    folder_id: link?.folder_id ?? (link ? "" : linkedFolder(v, q.scope).id),
  }));
  const [error, fail] = useState<Label>();
  const [url, target] = useState(link?.target_url || "");
  const [alias, slug] = useState(link?.slug || "");
  const [domain, host] = useState(link?.domain || "");
  const [domains, setDomains] = useState<Domain[]>([]);
  const [domainError, setDomainError] = useState<Label>();
  const [date, expiry] = useState(dateInput(link?.expires_at));
  const [max, limit] = useState(link?.max_clicks?.toString() || "");
  const [hours, setHours] = useState(0);
  const [badLimit, showLimit] = useState(false);
  const [accepted, accept] = useState("");
  // LinkUp keys per-variant counters by name. Removing or renaming a row
  // can drop its breakdown even when the link's total stays unchanged.
  const removed = (link?.ab_variants ?? []).filter(
    (old) => old.click_count > 0 && !o.variants.some((current) => current.name.trim() === old.name),
  );
  const warning = JSON.stringify(removed.map((old) => old.name));
  const confirmChange = removed.length > 0 && accepted !== warning;
  const patch = (part: Partial<Options>) => set({ ...o, ...part });
  const input = (k: "title" | "tags" | "ios_url" | "android_url" | "pin") => ({
    name: k,
    value: o[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => patch({ [k]: e.target.value }),
  });
  useEffect(() => {
    if (link) return;
    const c = new AbortController();
    api<{ domains: Domain[] }>("domains", "GET", undefined, c.signal)
      .then((d) => setDomains((d.domains || []).filter((d) => d.is_verified)))
      .catch((e) => {
        if (!c.signal.aborted) setDomainError(failure(e));
      });
    return () => c.abort();
  }, [link]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mutating || confirmChange) return;
    fail(undefined);
    showLimit(false);
    if (!link && alias && !/^[a-zA-Z0-9_-]{2,64}$/.test(alias)) {
      fail("badAlias");
      return;
    }
    if (
      max &&
      Number(max) !== link?.max_clicks &&
      (!Number.isSafeInteger(Number(max)) || Number(max) <= (link?.click_count || 0))
    ) {
      showLimit(true);
      return;
    }
    try {
      validate(o);
      const body = fields(o, link);
      if (link) {
        if (url !== link.target_url) body.target_url = url.trim();
        if (date !== dateInput(link.expires_at)) body.expires_at = date ? seconds(date) : 0;
        if (Number(max) !== (link.max_clicks || 0)) body.max_clicks = Number(max);
        await commit({ action: "edit", ids: [link.id], values: body });
      } else {
        const cleaned = url.trim();
        if (!o.title.trim()) {
          try {
            body.title = new URL(cleaned).hostname;
          } catch {
            fail("invalid");
            return;
          }
        }
        await commit({
          action: "create",
          values: {
            ...body,
            url: cleaned,
            custom_slug: alias,
            domain,
            max_clicks: max ? Number(max) : undefined,
            expires_at: date ? seconds(date) : undefined,
            expires_in_hours: hours || undefined,
          },
        });
      }
    } catch (e) {
      fail(failure(e));
    }
  }
  return (
    <form className="editor" onSubmit={submit} autoComplete="off">
      <div className="panel-form editor-scroll">
        <div className="lu-stack lu-tight url-box">
          <Destination value={url} change={target} creating={!link} />
        </div>
        <label className="field">
          {t.title}
          <input
            {...input("title")}
            placeholder={url.trim().match(/^https?:\/\/([^/?#@:]+)/i)?.[1] || copy.optional}
          />
        </label>
        {!link && domains.length > 0 && (
          <label className="field">
            {t.domain}
            <span className="select">
              <select name="domain" value={domain} onChange={(e) => host(e.target.value)}>
                <option value="">{cfg.domain || location.host}</option>
                {domains.map((d) => (
                  <option value={d.domain} key={d.id}>
                    {d.domain}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </span>
          </label>
        )}
        <ErrorNote error={domainError} />
        <label className="field">
          {copy.alias}
          <span className="field-prefix">
            <span>{domain || cfg.domain || location.host}/</span>
            <input
              name="slug"
              readOnly={!!link}
              value={alias}
              onChange={(e) => slug(e.target.value)}
              placeholder={t.auto}
              autoCapitalize="off"
              spellCheck={false}
              maxLength={64}
            />
          </span>
        </label>
        <label className="field">
          {t.folder}
          <span className="select">
            <select
              name="folder"
              value={o.folder_id}
              onChange={(e) => patch({ folder_id: e.target.value })}
            >
              {v.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name || copy.none}
                </option>
              ))}
            </select>
            <ChevronDown />
          </span>
        </label>
        <label className="field">
          {t.tags}
          <input {...input("tags")} placeholder="studio, ui" />
        </label>
        <div className="limits">
          <label className="field">
            {copy.expiration}
            <input
              type="datetime-local"
              name="expires"
              value={date}
              onChange={(e) => {
                expiry(e.target.value);
                setHours(0);
              }}
            />
          </label>
          <label className="field">
            {copy.max}
            <input
              type="number"
              name="max"
              min="1"
              step="1"
              inputMode="numeric"
              value={max}
              onChange={(e) => {
                limit(e.target.value);
                showLimit(false);
              }}
              placeholder={copy.unlimited}
            />
          </label>
        </div>
        {!link && (
          <div className="quick-expiry" role="group" aria-label={copy.expiration}>
            {[0, 1, 24, 168, 720].map((h) => (
              <button
                key={h}
                type="button"
                aria-pressed={!date && hours === h}
                onClick={() => {
                  setHours(h);
                  expiry("");
                }}
              >
                {h ? (h < 24 ? h + " h" : h / 24 + " " + t.day) : t.never}
              </button>
            ))}
          </div>
        )}
        {max && (
          <p className="lu-sm">
            {link && (
              <strong>
                {copy.clicks} · {link.click_count} ·{" "}
              </strong>
            )}
            {t.clickHint}
          </p>
        )}
        <details
          className="lu-rules"
          onInvalidCapture={(e) => {
            e.currentTarget.open = true;
          }}
        >
          <summary>
            <Icon name="lock" />
            {copy.advanced}
            {link?.has_pin ? " · PIN" : ""}
            <Icon name="chevron-down" />
          </summary>
          <div className="lu-stack">
            <div className="lu-pair">
              <label>
                PIN
                <input
                  type="password"
                  autoComplete="new-password"
                  {...input("pin")}
                  disabled={o.remove}
                  placeholder={link?.has_pin ? t.keepPin : t.optional}
                />
              </label>
              <label>
                {t.redirect}
                <select
                  value={o.redirect_type}
                  onChange={(e) => patch({ redirect_type: Number(e.target.value) })}
                >
                  <option value="302">302 · {t.temp}</option>
                  <option value="301">301 · {t.permanent}</option>
                </select>
              </label>
            </div>
            {link?.has_pin && (
              <label className="lu-check">
                <input
                  type="checkbox"
                  checked={o.remove}
                  onChange={(e) => patch({ remove: e.target.checked })}
                />
                {t.removePin}
              </label>
            )}
          </div>
        </details>
        <details
          className="lu-rules"
          onInvalidCapture={(event) => {
            event.currentTarget.open = true;
          }}
        >
          <summary>
            <Icon name="split" />
            {t.rules}
            <Icon name="chevron-down" />
          </summary>
          <div className="lu-stack">
            <p className="lu-sm">{t.order}</p>
            <div className="lu-pair">
              <label>
                iOS
                <input type="url" placeholder="https://" {...input("ios_url")} />
              </label>
              <label>
                Android
                <input type="url" placeholder="https://" {...input("android_url")} />
              </label>
            </div>
            {o.locales.map((item, i) => (
              <div className="lu-route" key={i}>
                <label>
                  {t.language}
                  <input
                    required
                    placeholder="es"
                    value={item.lang}
                    onChange={(e) =>
                      patch({
                        locales: o.locales.map((x, j) =>
                          i === j ? { ...x, lang: e.target.value } : x,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  {t.dest}
                  <input
                    required
                    type="url"
                    placeholder="https://"
                    value={item.url}
                    onChange={(e) =>
                      patch({
                        locales: o.locales.map((x, j) =>
                          i === j ? { ...x, url: e.target.value } : x,
                        ),
                      })
                    }
                  />
                </label>
                <Btn
                  icon="x"
                  label={t.remove}
                  onClick={() => patch({ locales: o.locales.filter((_, j) => j !== i) })}
                />
              </div>
            ))}
            <Btn
              icon="plus"
              show
              label={t.language}
              onClick={() => patch({ locales: [...o.locales, { lang: "", url: "" }] })}
            />
            {o.variants.map((v, i) => {
              const update = (part: Partial<typeof v>) =>
                patch({
                  variants: o.variants.map((x, j) => (j === i ? { ...x, ...part } : x)),
                });
              return (
                <div key={i} className="lu-variant">
                  <div className="lu-route">
                    <label>
                      {t.weight}
                      <input
                        required
                        min="1"
                        type="number"
                        value={v.weight || ""}
                        onChange={(e) => update({ weight: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      {t.variant} · {t.clicks} {v.click_count}
                      <input
                        required
                        value={v.name}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                    </label>
                    <Btn
                      icon="x"
                      label={t.remove}
                      onClick={() =>
                        patch({
                          variants: o.variants.filter((_, j) => j !== i),
                        })
                      }
                    />
                  </div>
                  <label>
                    {t.dest}
                    <input
                      required
                      type="url"
                      value={v.target_url}
                      placeholder="https://"
                      onChange={(e) => update({ target_url: e.target.value })}
                    />
                  </label>
                </div>
              );
            })}
            <Btn
              icon="plus"
              show
              label={t.variant + " A/B"}
              onClick={() =>
                patch({
                  variants: [
                    ...o.variants,
                    { name: "", weight: 50, target_url: "", click_count: 0 },
                  ],
                })
              }
            />
          </div>
        </details>

        {removed.length > 0 && (
          <label className="lu-check variant-warning">
            <input
              type="checkbox"
              name="confirm-variants"
              checked={accepted === warning}
              onChange={(e) => accept(e.currentTarget.checked ? warning : "")}
            />
            <span>
              {copy.variantWarning} <b>{removed.map((v) => v.name).join(", ")}</b>
            </span>
          </label>
        )}
      </div>
      {badLimit && (
        <p role="alert" className="lu-error">
          {copy.badLimit}
        </p>
      )}
      <ErrorNote error={error} />
      <div className="dialog-actions">
        <button className="button secondary" type="button" onClick={back} disabled={mutating}>
          {copy.cancel}
        </button>
        <button
          type="submit"
          className="button primary"
          disabled={mutating || confirmChange || !url.trim()}
        >
          {mutating ? t.busy : link ? t.save : t.create}
        </button>
      </div>
    </form>
  );
}
