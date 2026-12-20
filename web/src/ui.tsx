import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useId,
  type ReactNode,
} from "react";
import { messages, type Label, type Text } from "./i18n";
import type { Link, Clean } from "./model";
export const main = document.querySelector<HTMLElement>("#main")!;
export const cfg = main.dataset;
export const Locale = createContext<Text>(messages.en);
export const useText = () => useContext(Locale);
export function shortURL(l: Link, preview = false) {
  const host = l.domain || cfg.domain || location.host;
  const local =
    host === location.host &&
    ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  return (
    (local ? location.origin : "https://" + host) +
    (preview ? "/preview/" : "/") +
    l.slug
  );
}
export function Icon({ name }: { name: string }) {
  return (
    <svg className="lu-icon" aria-hidden="true">
      <use href={"#i-" + name} />
    </svg>
  );
}
export function Btn({
  label,
  icon,
  onClick,
  disabled,
  show = false,
  danger = false,
}: {
  label: string;
  icon: string;
  onClick: () => void;
  disabled?: boolean;
  show?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={
        "lu-btn " + (show ? "" : "lu-iconbtn ") + (danger ? "lu-danger" : "")
      }
      disabled={disabled}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <Icon name={icon} />
      {show && label}
    </button>
  );
}
export function Modal({
  title,
  children,
  close,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  const t = useText();
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className="lu-modal"
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="lu-between">
        <h2 id={id}>{title}</h2>
        <Btn label={t.close} icon="x" onClick={close} disabled={busy} />
      </div>
      {children}
    </dialog>
  );
}
export function Copy({
  value,
  show = false,
  label = "copy",
}: {
  value: string;
  show?: boolean;
  label?: "copy" | "copyUrl" | "copyKey";
}) {
  const t = useText(),
    [state, set] = useState<"ready" | "copied" | "manual">("ready");
  useEffect(() => {
    if (state === "copied") {
      const id = setTimeout(() => set("ready"), 1800);
      return () => clearTimeout(id);
    }
  }, [state]);
  const text = state === "copied" ? t.copied : t[label];
  return (
    <>
      <Btn
        label={text}
        icon={state === "copied" ? "check" : "copy"}
        show={show}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            set("copied");
          } catch {
            set("manual");
          }
        }}
      />
      <span className="lu-sr" role="status">
        {state === "copied" ? text : ""}
      </span>
      {state === "manual" && (
        <Modal title={t.manual} close={() => set("ready")}>
          <input
            aria-label={t.manual}
            value={value}
            readOnly
            onFocus={(e) => e.target.select()}
          />
        </Modal>
      )}
    </>
  );
}
export function ErrorNote({ error }: { error?: Label }) {
  const t = useText();
  return error ? (
    <p role="alert" className="lu-error">
      {t[error]} {error === "session" && <a href="/auth/login">{t.login}</a>}
    </p>
  ) : null;
}
export function Cleaned({ data }: { data: Clean }) {
  const t = useText();
  return (
    <div className="lu-clean" role="status">
      <div className="lu-row">
        <Icon name="circle-check" />
        <strong>{t.clean}</strong>
        <Copy value={data.clean_url} label="copyUrl" />
      </div>
      <code>{data.clean_url}</code>
      <div className="lu-row lu-sm">
        {data.stripped_params?.length ? (
          <>
            {t.removed}
            {data.stripped_params.map((s) => (
              <del key={s}>{s}</del>
            ))}
          </>
        ) : (
          t.already
        )}
      </div>
    </div>
  );
}
export function Confirm({
  name,
  action,
  close,
  busy,
  error,
  note = "confirm",
  label = "delete",
}: {
  name: string;
  action: () => void;
  close: () => void;
  busy: boolean;
  error?: Label;
  note?: Label;
  label?: Label;
}) {
  const t = useText();
  return (
    <Modal title={t[label] + " · " + name} close={close} busy={busy}>
      <p>{t[note]}</p>
      <ErrorNote error={error} />
      <div className="lu-end">
        <button className="lu-btn" disabled={busy} onClick={close}>
          {t.cancel}
        </button>
        <button className="lu-btn lu-red" disabled={busy} onClick={action}>
          {t[label]}
        </button>
      </div>
    </Modal>
  );
}
