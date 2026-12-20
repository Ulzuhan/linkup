import { useId } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { useAnalytics } from "./model";
import { delta, type LinkData } from "./analytics";

const palette: Record<string, string> = {
  triangle: "#ffbc79",
  star: "#b598ff",
  bloom: "#3ce0c0",
  layers: "#6fdaff",
  sparkle: "#c7e46c",
  barsAlt: "#a2dcff",
  wave: "#ff81ac",
  planet: "#79a2ff",
  bars: "#b098ff",
  rings: "#f7906a",
};
export function Logo({ link }: { link: LinkData }) {
  const id = "logo" + useId().replace(/[^a-z0-9]/gi, "");
  // An abstract, local mark derived from the title. Never fetch favicons
  // from destinations or include a target address in an analytics report.
  const key = link.title.split(/\s/)[0] || link.slug;
  const value = Array.from(key).reduce((n, c) => (Math.imul(n, 31) ^ c.charCodeAt(0)) >>> 0, 5381);
  const kind = Object.keys(palette)[value % Object.keys(palette).length];
  const color = palette[kind] || "#65deec";
  const paint = "url(#" + id + ")";
  const symbol = () => {
    switch (kind) {
      case "planet":
        return (
          <g transform="rotate(-33 20 20)">
            <circle cx="20" cy="20" r="10.5" fill={paint} />
            <ellipse cx="20" cy="20" rx="16" ry="5.25" stroke="#e8f6ff" strokeWidth="1.6" fill="none" />
            <path d="M9.6 20a10.4 10.4 0 0 1 20.8 0" fill={paint} />
            <circle cx="33" cy="12" r="1.7" fill="#86f6ff" />
          </g>
        );
      case "star":
        return (
          <g fill={paint}>
            <path d="M17.8 5.4h3.5l.6 10.1L29.4 9l2.2 2.4-6.8 7.1 10 .4v3.3l-10.1.4 6.7 6.9-2.4 2.3-7.2-6.6-.4 9.4h-3.5l-.4-9.4-7 6.6-2.5-2.4 6.6-6.8-9.4-.5V19l9.5-.5L8 11.6l2.5-2.5 6.9 6.5z" />
          </g>
        );
      case "bloom":
        return (
          <g fill={paint} transform="rotate(37 20 20)">
            <ellipse cx="19.9" cy="20" rx="6.4" ry="14" />
            <ellipse cx="20" cy="20" rx="6.4" ry="14" transform="rotate(90 20 20)" opacity=".88" />
          </g>
        );
      case "triangle":
        return (
          <path fill={paint} d="M5 31 17.8 8h5L11 31Zm10.3 0 9.5-17 10 17h-6.5l-3.6-6.8-3.8 6.8Z" />
        );
      case "wave":
        return (
          <path
            fill="none"
            stroke={paint}
            strokeLinecap="round"
            strokeWidth="3.4"
            d="M7 18v5m6-10v14m7-20v26m7-18v11m6-7v4"
          />
        );
      case "layers":
        return (
          <g fill={paint}>
            <path d="m20 4-14 9 14 9 14-9Z" />
            <path opacity=".72" d="m6 18 14 9 14-9v5l-14 9-14-9z" />
          </g>
        );
      case "rings":
        return (
          <g fill="none" stroke={paint} strokeWidth="3">
            <circle cx="16" cy="18" r="9" />
            <circle cx="24" cy="22" r="9" />
          </g>
        );
      case "sparkle":
        return (
          <path
            d="M20 4C23 16 24 17 36 20 24 23 23 24 20 36 17 24 16 23 4 20 16 17 17 16 20 4"
            fill={paint}
          />
        );
      default:
        return (
          <g fill={paint} transform="rotate(35 20 20)">
            <rect x="8" y="8" width="6" height="24" rx="3" />
            <rect x="17" y="8" width="6" height="24" rx="3" />
            <rect x="26" y="8" width="6" height="24" rx="3" />
          </g>
        );
    }
  };
  return (
    <span className="logo" aria-hidden style={{ "--tone": color } as React.CSSProperties}>
      <svg viewBox="0 0 40 40">
        <defs>
          <linearGradient id={id} x2=".65" y2="1">
            <stop stopColor="#fff" />
            <stop offset=".52" stopColor={color} />
            <stop offset="1" stopColor={kind === "planet" ? "#45f4ff" : color} stopOpacity=".75" />
          </linearGradient>
        </defs>
        {symbol()}
      </svg>
    </span>
  );
}

export function Change({ value, previous }: { value: number; previous: number | null }) {
  const { t, pct } = useAnalytics();
  const difference = delta(value, previous);
  if (difference === null)
    return (
      <span className="change flat" aria-label={t.noData}>
        —
      </span>
    );
  if (difference === "fresh")
    return (
      <span className="change fresh" title={t.fromZero}>
        {t.fresh}
      </span>
    );
  const Icon = difference > 0 ? ArrowUpRight : difference < 0 ? ArrowDownRight : Minus;
  return (
    <span
      className={"change " + (difference === 0 ? "flat" : difference > 0 ? "up" : "down")}
      title={t.previous + " · " + previous?.toLocaleString(document.documentElement.lang)}
    >
      <Icon size={15} />
      <span className="sr">{difference < 0 ? "−" : difference > 0 ? "+" : ""}</span>
      {pct(Math.abs(difference))}
    </span>
  );
}

// A shape-preserving cubic spline passes through every sample without inventing extrema.
export function path(v: number[], x: (i: number) => number, y: (n: number) => number) {
  if (!v.length) return "";
  const slopes = v.slice(1).map((m, i) => y(m) - y(v[i]));
  const derivatives = v.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === v.length - 1) return slopes[i - 1];
    const a = slopes[i - 1],
      b = slopes[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const pt = (a: number, b: number) => a.toFixed(2) + " " + b.toFixed(2);
  let p = "M" + pt(x(0), y(v[0]));
  for (let i = 1; i < v.length; i++) {
    const step = (x(i) - x(i - 1)) / 3;
    p +=
      "C" +
      pt(x(i - 1) + step, y(v[i - 1]) + derivatives[i - 1] / 3) +
      " " +
      pt(x(i) - step, y(v[i]) - derivatives[i] / 3) +
      " " +
      pt(x(i), y(v[i]));
  }
  return p;
}
export function Spark({ link }: { link: LinkData }) {
  const { stats } = useAnalytics();
  const days = stats.end - stats.from;
  const groups = Math.min(17, days);
  if (groups < 2 || !link.spark)
    return (
      <span className="spark" aria-hidden>
        —
      </span>
    );
  const reduced = link.spark.map(
    (v, i) => v / (Math.floor(((i + 1) * days) / groups) - Math.floor((i * days) / groups)),
  );
  const max = Math.max(...reduced, 1),
    min = Math.min(...reduced);
  const line = path(
    reduced,
    (i) => 1 + (i * 80) / (groups - 1),
    (v) => 23 - (20 * (v - min)) / Math.max(max - min, 1),
  );
  return (
    <svg className="spark" viewBox="0 0 82 26" aria-hidden>
      <path d={line + "L81 26H1Z"} fill="currentColor" opacity=".085" />
      <path d={line} stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" fill="none" />
    </svg>
  );
}
