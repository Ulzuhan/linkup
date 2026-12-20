import { useState, type ReactNode } from "react";
import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  Copy,
  QrCode,
  GitFork,
  Globe2,
  Hourglass,
  LockKeyhole,
  Monitor,
  Smartphone,
  Link2,
  Plus,
  Route,
  Sparkles,
  TimerReset,
  Languages,
  ClipboardCheck,
} from "lucide-react";
import { protocol } from "../library/model";
import { useEditor } from "./controller";
import {
  validTag,
  destination,
  isVariant,
  variantIndex,
  variantLabel,
  ruleKeys,
  type Draft,
  type Outcome,
} from "./draft";
export const caseIcons = {
  simple: Link2,
  pin: LockKeyhole,
  smart: Route,
  ab: GitFork,
  expired: Hourglass,
  new: Plus,
};
export function OutcomeIcon({
  code,
  size = 18,
}: {
  code: Outcome | "desktop" | "expired" | "locked" | "paused" | "spent";
  size?: number;
}) {
  if (code === "ios") return <Smartphone size={size} />;
  if (code === "android")
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 17a9 9 0 1 1 18 0H3ZM5.5 4.7l2.6 4.1m10.4-4.1-2.6 4.1" />
        <path d="M8 13h.1m7.8 0h.1" strokeWidth="2.4" />
      </svg>
    );
  if (code === "desktop") return <Monitor size={size} />;
  if (isVariant(code)) {
    const i = variantIndex(code);
    return <b className={"letter " + (i % 2 ? "b" : "a")}>{variantLabel(i)}</b>;
  }
  if (code === "main") return <Globe2 size={size} />;
  if (code === "locked") return <LockKeyhole size={size} />;
  if (code === "expired" || code === "paused" || code === "spent")
    return <TimerReset size={size} />;
  return <Languages size={size} />;
}
export function CaseMark({ d }: { d: Draft }) {
  const mark = !d.targets.main
    ? "new"
    : d.protected
      ? "pin"
      : d.ab
        ? "ab"
        : ruleKeys(d).length
          ? "smart"
          : "simple";
  const Icon = caseIcons[mark];
  return (
    <span className={"case-mark " + (mark === "ab" ? "experiment" : mark)} aria-hidden="true">
      {mark === "smart" ? (
        <svg width="45" height="45" viewBox="0 0 46 46" fill="none">
          <defs>
            <linearGradient
              id="planet"
              x1="13"
              x2="33"
              y1="13"
              y2="31"
              gradientUnits="userSpaceOnUse"
            >
              <stop stopColor="#d4efff" />
              <stop offset=".37" stopColor="#7dccff" />
              <stop offset=".69" stopColor="#616ae9" />
              <stop offset="1" stopColor="#442797" />
            </linearGradient>
          </defs>
          <circle cx="23" cy="23" r="11" fill="url(#planet)" />
          <path
            d="M12.3 20.4C5.2 27.9 4.5 33.3 9.5 33.6c5.1.4 13.2-3.4 20.9-9.4 9.2-7.5 11.7-16 .2-12.4"
            stroke="#dbf7ff"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <circle cx="9.5" cy="11" r="1.4" fill="#9ceaff" />
          <circle cx="36" cy="33" r="1.9" fill="#aa9bff" />
        </svg>
      ) : (
        <Icon size={23} />
      )}
    </span>
  );
}

export function IconAction({
  label,
  children,
  onClick,
  className = "",
  disabled = false,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon-action " + className}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
export function CopyButton({
  text,
  label,
  large = false,
}: {
  text: string;
  label: string;
  large?: boolean;
}) {
  const { copy, t, toast } = useEditor();
  const [stamp, setStamp] = useState<number | null>(null);
  const copied = !!stamp && stamp === toast?.id;
  const Icon = copied ? ClipboardCheck : Copy;
  return (
    <button
      type="button"
      onClick={async () => setStamp(await copy(text))}
      className={large ? "btn secondary" : "icon-action edit-copy"}
      aria-label={label}
      title={label}
    >
      <Icon size={large ? 17 : 16} />
      {large && (copied ? t.copied : label)}
    </button>
  );
}
export function QR({ large = false }: { large?: boolean }) {
  const { t, item, dialog, labels } = useEditor();
  const code = item?.slug || "";
  const [fail, setFail] = useState("");
  if (!item)
    return (
      <span className="qr-empty" title={t.qrFuture}>
        <QrCode size={23} />
      </span>
    );
  const src = "/api/links/" + encodeURIComponent(item.id) + "/qr.png";
  if (fail === code)
    return (
      <span className="qr-empty">
        <span role="alert">{t.qrError}</span>
      </span>
    );
  const img = (
    <img
      src={src}
      width={large ? 235 : 72}
      height={large ? 235 : 72}
      alt={large ? t.qrTitle : ""}
      onError={() => setFail(code)}
    />
  );
  if (large)
    return (
      <div className="share-body">
        <div className="qr-large">{img}</div>
        <code>{protocol(item)}</code>
        <p>{labels.qrInfo}</p>
        <div className="share-actions">
          <CopyButton large text={protocol(item)} label={t.copy} />
          <a className="btn primary" download={"LinkUp-" + code + ".png"} href={src}>
            <ArrowDownToLine size={17} />
            {t.download}
          </a>
        </div>
      </div>
    );
  return (
    <button
      type="button"
      className="qr"
      title={t.qr}
      aria-label={t.qr}
      onClick={() => dialog("qr")}
    >
      {img}
    </button>
  );
}
export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      className="toggle-line"
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
    >
      <span>{label}</span>
      <span className="switch" aria-hidden="true" />
    </button>
  );
}
export function SelectFrame({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <span className={"select-frame" + (icon ? " with-icon" : "")}>
      {icon}
      {children}
      <ChevronDown size={15} />
    </span>
  );
}

export function LocaleEntry({
  onAccept,
  onCancel,
  visitor = false,
}: {
  onAccept: (tag: string) => boolean;
  onCancel: () => void;
  visitor?: boolean;
}) {
  const { t } = useEditor();
  const [tag, write] = useState("");
  const [invalid, fail] = useState(false);
  return (
    <form
      className="add-extra"
      onSubmit={(event) => {
        event.preventDefault();
        const value = tag.trim().toLowerCase();
        if (!validTag(value) || !onAccept(value)) fail(true);
      }}
    >
      <label>
        <span className="label">{visitor ? t.language : t.customLang}</span>
        <input
          className="edit-field"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="pt-BR"
          autoFocus
          value={tag}
          aria-invalid={invalid}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            }
          }}
          onChange={(e) => {
            write(e.target.value);
            fail(false);
          }}
        />
      </label>
      <button type="submit" className="btn primary">
        {visitor ? t.simulate : t.add}
      </button>
      <button type="button" className="text-btn" onClick={onCancel}>
        {t.cancel}
      </button>
      {invalid && (
        <p className="error-text" role="alert">
          {visitor ? t.visitorTagError : t.tagError}
        </p>
      )}
    </form>
  );
}

export function Destination({
  code,
  label,
  hideLabel = false,
  placeholder,
}: {
  code: Outcome;
  label: string;
  hideLabel?: boolean;
  placeholder?: string;
}) {
  const { t, d, errors, decision, change, submitted, notify, saved, legacy } = useEditor();
  const [blurred, blur] = useState(false);
  const value = destination(d, code);
  const issue = errors[code],
    err = issue && !!(submitted || blurred || value);
  const removed = decision?.removed[code];
  const cleaned = decision?.clean[code];
  const id = "dest-" + code;
  const main = code === "main";
  function set(v: string) {
    if (isVariant(code)) {
      change({
        variants: d.variants.map((a, i) =>
          i === variantIndex(code) ? { ...a, target_url: v } : a,
        ),
      });
    } else change({ targets: { ...d.targets, [code]: v } });
  }
  return (
    <div className={"edit-destination " + (main ? "primary-url" : "")}>
      <label className={hideLabel ? "sr" : "label"} htmlFor={id}>
        {label}
      </label>
      <div className={"input-shell" + (err ? " error" : "")}>
        {main && <Link2 size={18} />}
        <input
          type="text"
          autoComplete="off"
          id={id}
          dir="ltr"
          data-fix={code}
          inputMode="url"
          title={value || label}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck="false"
          placeholder={placeholder || "https://…"}
          value={value}
          onChange={(e) => set(e.target.value)}
          onBlur={() => blur(true)}
          aria-invalid={err || undefined}
          aria-describedby={err || removed ? id + "-help" : undefined}
        />
        {main && (
          <span className="valid" aria-hidden="true">
            {!err && value && cleaned ? <Check size={15} /> : null}
          </span>
        )}
      </div>
      {err ? (
        <p id={id + "-help"} className="error-text">
          {t[issue]}
        </p>
      ) : removed && cleaned ? (
        <div className="cleaner" id={id + "-help"}>
          <small>
            {t.cleaned} <span>{removed.join(", ")}</span>
            {main && !saved && <span className="retention">{legacy.originalHint}</span>}
          </small>
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              set(cleaned);
              notify(t.cleanDone);
            }}
          >
            <Sparkles size={15} />
            {t.cleanNow}
          </button>
        </div>
      ) : null}
    </div>
  );
}
