import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  LockKeyhole,
  QrCode,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { api } from "../model";
import { cfg, useText } from "../ui";
import { Status } from "./components";
import { useI18n, type Link, type State } from "./model";
import { words } from "./qr-i18n";
import { forgeURL } from "./qr";
import { useNavigationMode } from "../shell";
type QRInfo = { short_url: string; state: State; has_pin: boolean; expires_at?: number };
export function QRPanel({ row }: { row: Link }) {
  const { lang, t } = useI18n(),
    q = words(lang),
    c = useText();
  const path = "links/" + encodeURIComponent(row.id) + "/qr";
  const [view, load] = useState<QRInfo>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [title, include] = useState(false);
  const theme = useNavigationMode();
  useEffect(() => {
    const clear = () => include(false);
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);
  const [copy, show] = useState<"ok" | "manual">();
  useEffect(() => {
    const controller = new AbortController();
    api<QRInfo>(path, "GET", undefined, controller.signal)
      .then((info) => {
        if (!controller.signal.aborted) load(info);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [path, attempt]);
  useEffect(() => {
    if (!view?.expires_at || view.state !== "active") return;
    const id = setTimeout(
      () => retry((v) => v + 1),
      Math.max(500, Math.min(2_147_483_647, view.expires_at * 1000 - Date.now() + 100)),
    );
    return () => clearTimeout(id);
  }, [view]);
  useEffect(() => {
    if (copy !== "ok") return;
    const id = setTimeout(() => show(undefined), 1700);
    return () => clearTimeout(id);
  }, [copy]);
  if (failed)
    return (
      <div className="qr-share">
        <p role="alert">{q.error}</p>
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            load(undefined);
            fail(false);
            retry((a) => a + 1);
          }}
        >
          <RefreshCw size={17} />
          {c.retry}
        </button>
      </div>
    );
  if (!view)
    return (
      <p role="status" className="qr-loading">
        {c.loading}
      </p>
    );
  const url = view.short_url;
  return (
    <div className="qr-share">
      <div className="qr-paper">
        <img
          width="216"
          height="216"
          src={"/api/" + path + ".png"}
          alt={t.qr + " · " + url}
          onError={() => fail(true)}
        />
      </div>
      <div className="qr-address">
        <span>
          <small>{q.short}</small>
          <code dir="ltr">{url}</code>
        </span>
        <button
          className="icon-btn"
          aria-label={copy === "ok" ? c.copied : c.copy}
          title={c.copy}
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              show("ok");
            } catch {
              show("manual");
            }
          }}
        >
          {copy === "ok" ? <Check size={17} /> : <Copy size={17} />}
        </button>
      </div>
      {copy === "manual" && (
        <input
          autoFocus
          aria-label={c.manual}
          onFocus={(e) => e.target.select()}
          readOnly
          value={url}
        />
      )}
      <div className="qr-flags">
        <Status state={view.state} />
        {view.has_pin && (
          <span>
            <LockKeyhole size={14} />
            {q.pin}
          </span>
        )}
      </div>
      {view.state !== "active" ? (
        <p className="qr-warn" role="alert">
          <TriangleAlert size={16} />
          {q.blocked}
        </p>
      ) : (
        <p>{q.keep}</p>
      )}
      <div className="qr-downloads">
        {["png", "svg"].map((ext) => (
          <a
            key={ext}
            className={"button " + (ext === "png" ? "primary" : "secondary")}
            href={"/api/" + path + "." + ext}
            download={"linkup-" + row.slug + "." + ext}
          >
            <Download size={16} />
            {ext.toUpperCase()}
          </a>
        ))}
      </div>
      {cfg.forge && (
        <div className="qr-forge">
          <a
            href={forgeURL(cfg.forge, url, title ? row.title : undefined, { lang, theme })}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            <span>
              <QrCode size={19} />
            </span>
            {c.design}
            <ArrowUpRight size={17} />
          </a>
          <p>{title ? q.withTitle : q.private}</p>
          {row.title && row.title !== row.slug && (
            <label>
              <input type="checkbox" autoComplete="off" checked={title} onChange={(e) => include(e.target.checked)} />
              {q.include}
            </label>
          )}
        </div>
      )}
    </div>
  );
}
