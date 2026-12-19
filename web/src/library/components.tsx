import {
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useId,
  type ReactNode,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Folder, FolderOpen, SquareCheck, Square, Minus } from "lucide-react";
import {
  useI18n,
  useLibrary,
  linkedFolder,
  dayDiff,
  type Link,
  type State,
  type View,
} from "./model";

export function Status({ state }: { state: State }) {
  const { t } = useI18n();
  return (
    <span className={"pill " + state}>
      <i />
      {t[state]}
    </span>
  );
}
export function Expiry({ row }: { row: Link }) {
  const { t, date, phrase } = useI18n(),
    { v } = useLibrary();
  if (!row.expires) return <span className="subtle">{t.noDate}</span>;
  const days = dayDiff(row.expires, v.today),
    soon = days >= 0 && days <= 7 && row.status === "active";
  return (
    <time
      dateTime={row.expires}
      className={soon ? "soon" : ""}
      title={date(row.raw.expires_at! * 1000, true)}
    >
      {soon
        ? days === 0
          ? t.today
          : days === 1
            ? t.tomorrow
            : phrase("inDays", days)
        : date(row.expires)}
    </time>
  );
}
export function FolderName({ id, v }: { id: string; v: View }) {
  const f = linkedFolder(v, id),
    { t } = useI18n();
  return (
    <span className="folder-name">
      {id ? (
        <Folder className={"tone " + f.color} size={16} />
      ) : (
        <FolderOpen className="subtle" size={16} />
      )}
      <span className="elide">{id ? f.name : t.none}</span>
    </span>
  );
}
export function Tick({
  checked,
  partial,
  label,
  change,
  disabled = false,
}: {
  checked: boolean;
  partial?: boolean;
  label: string;
  change: () => void;
  disabled?: boolean;
}) {
  return (
    <label className="tick" onClick={(e) => e.stopPropagation()} title={label}>
      <input
        ref={(el) => {
          if (el) el.indeterminate = !!partial;
        }}
        aria-label={label}
        checked={checked}
        type="checkbox"
        onChange={change}
        disabled={disabled}
      />
      {partial ? (
        <span className="mixed">
          <Minus size={13} />
        </span>
      ) : checked ? (
        <SquareCheck size={18} />
      ) : (
        <Square size={18} />
      )}
    </label>
  );
}
export function CopyButton({
  value,
  dest = false,
  big = false,
  after,
}: {
  value: string;
  dest?: boolean;
  big?: boolean;
  after?: () => void;
}) {
  const { t } = useI18n(),
    { copy } = useLibrary();
  const label = dest ? t.copyDest : t.copy;
  const [done, set] = useState(false);
  useEffect(() => {
    if (done) {
      const id = setTimeout(() => set(false), 1500);
      return () => clearTimeout(id);
    }
  }, [done]);
  const I = done ? Check : Copy;
  return (
    <button
      type="button"
      title={label}
      aria-label={label + " · " + value}
      className={big ? "button primary" : "icon-btn copy"}
      onClick={(e) => {
        e.stopPropagation();
        copy(value, dest);
        set(true);
        after?.();
      }}
    >
      <I size={big ? 17 : 14} />
      {big && label}
    </button>
  );
}
export function Floating({
  label,
  trigger,
  children,
  className = "",
  align = "right",
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
  align?: "left" | "right";
}) {
  const id = useId(),
    btn = useRef<HTMLButtonElement>(null),
    pop = useRef<HTMLDivElement>(null);
  const [show, set] = useState(false);
  const [pos, position] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    if (!show) return;
    const node = pop.current!,
      anchor = btn.current!;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const height = innerHeight - 20;
      const left = Math.max(
        10,
        Math.min(
          align === "right" ? rect.right - node.offsetWidth : rect.left,
          document.documentElement.clientWidth - node.offsetWidth - 10,
        ),
      );
      const bottom = rect.bottom + 6;
      const top =
        bottom + node.offsetHeight <= height + 10
          ? bottom
          : Math.max(10, rect.top - node.offsetHeight - 6);
      position({ left, top, maxHeight: Math.min(innerHeight - top - 10, height) });
    };
    const outside = (e: Event) => {
      if (!node.contains(e.target as Node) && !anchor.contains(e.target as Node)) set(false);
    };
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        set(false);
        anchor.focus({ preventScroll: true });
      }
      if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const all = Array.from(
          node.querySelectorAll("button:not(:disabled)"),
        ) as HTMLButtonElement[];
        const current = all.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? all.length - 1
              : (current + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
        all[next]?.focus({ preventScroll: true });
      }
      if (e.key === "Tab") {
        set(false);
        anchor.focus({ preventScroll: true });
      }
    };
    place();
    const focus = requestAnimationFrame(() =>
      node
        .querySelector<HTMLButtonElement>("[aria-pressed=true],button:not(:disabled)")
        ?.focus({ preventScroll: true }),
    );
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("keydown", keyboard);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      cancelAnimationFrame(focus);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("keydown", keyboard);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [show, align]);
  const done = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!(e.target as Element).closest("button")) return;
    set(false);
    btn.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        title={label}
        aria-label={label}
        className={className}
        aria-expanded={show}
        aria-controls={show ? id : undefined}
        onClick={(e) => {
          e.stopPropagation();
          set((x) => !x);
        }}
      >
        {trigger}
      </button>
      {show &&
        createPortal(
          <div
            role="group"
            aria-label={label}
            className="surface popover"
            style={pos}
            ref={pop}
            id={id}
            onClick={done}
          >
            {children}
          </div>,
          document.querySelector(".library")!,
        )}
    </>
  );
}
// Equal-width bars represent independent links, not a time series.
export function Spark({ values }: { values: View["chart"] }) {
  const max = Math.max(1, ...values.map((r) => r.clicks));
  const id = "library-bars" + useId().replaceAll(":", "");
  return (
    <svg
      viewBox="0 0 140 46"
      className="spark"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".2" />
        </linearGradient>
      </defs>
      {Array.from({ length: 14 }, (_, i) => {
        const row = values[13 - i];
        const h = row?.clicks ? Math.max(3, (row.clicks / max) * 41) : 1;
        return (
          <rect
            key={i}
            x={i * 10 + 1}
            y={44 - h}
            width="7"
            height={h}
            rx="2"
            fill={"url(#" + id + ")"}
            opacity={row?.clicks ? 1 : 0.28}
          />
        );
      })}
    </svg>
  );
}
