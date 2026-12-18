import { useId, useEffect, useState, type FormEvent } from "react";
import {
  api,
  fields,
  validate,
  failure,
  type Options,
  type Link,
  type Folder,
  type Clean,
} from "./model";
import { Btn, Modal, Icon, Cleaned, ErrorNote, useText, shortURL } from "./ui";
import type { Label } from "./i18n";

export function Destination({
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
export function dateInput(timestamp?: number) {
  if (!timestamp) return "";
  const d = new Date(timestamp * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function seconds(str: string) {
  const v = Math.floor(new Date(str).getTime() / 1000);
  if (!v || v <= Date.now() / 1000) throw new Error("badDate");
  return v;
}
export function Editor({
  link,
  initial,
  folders,
  close,
  apply,
  saved,
}: {
  link?: Link;
  initial: Options;
  folders: Folder[];
  close: () => void;
  apply?: (v: Options) => void;
  saved?: (l: Link) => void;
}) {
  const t = useText(),
    [o, set] = useState(initial),
    [busy, wait] = useState(false),
    [error, fail] = useState<Label>();
  const [url, target] = useState(link?.target_url ?? ""),
    [date, expiry] = useState(dateInput(link?.expires_at)),
    [max, limit] = useState(link?.max_clicks?.toString() ?? "");
  const patch = (part: Partial<Options>) => set({ ...o, ...part });
  const input = (k: "title" | "tags" | "ios_url" | "android_url" | "pin") => ({
    value: o[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      patch({ [k]: e.target.value }),
  });
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    wait(true);
    fail(undefined);
    try {
      validate(o);
      const body = fields(o, link);
      if (!link) {
        apply!(o);
        return;
      }
      if (url !== link.target_url) body.target_url = url.trim();
      if (date !== dateInput(link.expires_at))
        body.expires_at = date ? seconds(date) : 0;
      if (Number(max) !== (link.max_clicks || 0)) body.max_clicks = Number(max);
      const updated = await api<Link>("links/" + link.id, "PATCH", body);
      saved!(updated);
    } catch (e) {
      fail(failure(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title={link ? t.edit : t.advanced} close={close} busy={busy}>
      <form className="lu-stack" onSubmit={submit} autoComplete="off">
        {link && (
          <>
            <code>{shortURL(link)}</code>
            <div className="lu-stack lu-tight">
              <Destination value={url} change={target} />
            </div>
            <div className="lu-pair">
              <label>
                {t.expiry}
                <input
                  type="datetime-local"
                  value={date}
                  onChange={(e) => expiry(e.target.value)}
                />
              </label>
              <label>
                {t.clickLimit}
                <input
                  type="number"
                  min="1"
                  step="1"
                  aria-describedby={Number(max) > 0 ? "edit-limit-hint" : undefined}
                  placeholder={t.none}
                  value={max}
                  onChange={(e) => limit(e.target.value)}
                />
              </label>
            </div>
            {Number(max) > 0 && (
              <p id="edit-limit-hint" className="lu-sm">
                {t.clickHint}
              </p>
            )}
          </>
        )}
        <div className="lu-pair">
          <label>
            {t.title}
            <input {...input("title")} />
          </label>
          <label>
            {t.folder}
            <select
              value={o.folder_id}
              onChange={(e) => patch({ folder_id: e.target.value })}
            >
              <option value="">{t.noFolder}</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t.tags}
          <input {...input("tags")} />
        </label>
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
                <input
                  type="url"
                  placeholder="https://"
                  {...input("ios_url")}
                />
              </label>
              <label>
                Android
                <input
                  type="url"
                  placeholder="https://"
                  {...input("android_url")}
                />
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
                  onClick={() =>
                    patch({ locales: o.locales.filter((_, j) => j !== i) })
                  }
                />
              </div>
            ))}
            <Btn
              icon="plus"
              show
              label={t.language}
              onClick={() =>
                patch({ locales: [...o.locales, { lang: "", url: "" }] })
              }
            />
            {o.variants.map((v, i) => {
              const update = (part: Partial<typeof v>) =>
                patch({
                  variants: o.variants.map((x, j) =>
                    j === i ? { ...x, ...part } : x,
                  ),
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
                        onChange={(e) =>
                          update({ weight: Number(e.target.value) })
                        }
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
        <ErrorNote error={error} />
        <div className="lu-end">
          <button
            type="button"
            className="lu-btn"
            disabled={busy}
            onClick={close}
          >
            {t.cancel}
          </button>
          <button className="lu-btn lu-primary" disabled={busy}>
            {busy ? t.busy : link ? t.save : t.apply}
          </button>
        </div>
      </form>
    </Modal>
  );
}
