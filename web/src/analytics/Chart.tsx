import { useLayoutEffect, useRef, useState } from "react";
import {
  CalendarDays,
  ChartNoAxesCombined,
  Link2,
  MousePointerClick,
  TrendingUp,
  TableProperties,
  LineChart,
  Info,
  History,
} from "lucide-react";
import { useAnalytics } from "./model";
import { Change, path } from "./Visuals";
function Metrics() {
  const { stats: s, t, n, date, decimal, route, db } = useAnalytics();
  if (!s.measured)
    return (
      <dl className="metrics waiting">
        <div className="total">
          <dt>
            <History />
            {t.lifetime}
          </dt>
          <dd>{n(s.allTime)}</dd>
        </div>
        <div>
          <dt>
            <MousePointerClick />
            {db.firstDay > db.today ? t.partialToday : t.liveToday}
          </dt>
          <dd>{n(s.today)}</dd>
        </div>
      </dl>
    );
  return (
    <dl className="metrics">
      <div className="total">
        <dt>
          <MousePointerClick />
          {t.clicksTitle}
        </dt>
        <dd>
          {n(s.total)}
          {route.compare && s.comparable && <Change value={s.total} previous={s.past} />}
        </dd>
      </div>
      <div>
        <dt>
          <ChartNoAxesCombined />
          {t.daily}
        </dt>
        <dd>{s.average === null ? "—" : decimal(s.average)}</dd>
      </div>
      <div>
        <dt>
          <TrendingUp />
          {t.best}
        </dt>
        <dd>
          {s.best ? (
            <>
              {n(s.best.count!)}
              <span className="best-date">{date(s.best.day)}</span>
            </>
          ) : (
            "—"
          )}
        </dd>
      </div>
      {s.current ? (
        <div>
          <dt>
            <History />
            {t.lifetime}
          </dt>
          <dd>{n(s.allTime)}</dd>
        </div>
      ) : (
        <div>
          <dt>
            <Link2 />
            {t.clicked}
          </dt>
          <dd>
            {n(s.withClicks)}
            <span className="sample-of">/ {n(s.rows.length)}</span>
          </dd>
        </div>
      )}
    </dl>
  );
}
function Table() {
  const { t, stats, route, n, date } = useAnalytics();
  const compare = route.compare && stats.comparable;
  return (
    <div className="sheet" role="region" tabIndex={0} aria-label={t.dailyValues}>
      <table>
        <caption className="sr">{t.dailyValues}</caption>
        <thead>
          <tr>
            <th>{t.day}</th>
            <th>{t.clicks}</th>
            {compare && (
              <>
                <th>{t.previous}</th>
                <th>{t.change}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {stats.timeline.toReversed().map((item) => (
            <tr key={item.day}>
              <th scope="row">
                {date(item.day)}
                {stats.changes.includes(item.day) && (
                  <span className="change-ab" title={t.changed}>
                    A/B<span className="sr"> · {t.changed}</span>
                  </span>
                )}
              </th>
              <td>{item.count === null ? t.noData : n(item.count)}</td>
              {compare && (
                <>
                  <td>
                    <span>{date(item.previousDay)}</span> {n(item.past!)}
                  </td>
                  <td>
                    <Change value={item.count!} previous={item.past} />
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function niceMax(n: number) {
  if (n <= 4) return 4;
  const step = n / 4,
    mag = 10 ** Math.floor(Math.log10(step));
  return (
    4 *
    mag *
    ([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(
      (x) => x * mag >= step && Number.isInteger(x * mag),
    ) ?? 10)
  );
}
function Plot() {
  const { t, stats: s, n, route, date } = useAnalytics();
  const el = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 920, h: 226 });
  const [hot, highlight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect;
      if (w && h) setSize({ w, h });
    });
    ro.observe(el.current!);
    return () => ro.disconnect();
  }, []);
  const { w, h } = size;
  const narrow = w < 530;
  const timeline = s.timeline,
    N = s.period;
  const compare = route.compare && s.comparable;
  const max = niceMax(Math.max(...timeline.map((p) => Math.max(p.count ?? 0, compare ? p.past! : 0))));
  const start = s.from - s.start;
  const left = max >= 10000 ? 56 : max >= 1000 ? 42 : 30,
    right = w - (narrow ? 12 : 19),
    top = 22,
    bottom = h - 30;
  const step = (right - left) / (N - 1);
  const x = (i: number) => left + step * i,
    y = (v: number) => bottom - ((bottom - top) * v) / max;
  const current = path(
    timeline.slice(start).map((p) => p.count!),
    (i) => x(start + i),
    y,
  );
  const older = compare
    ? path(
        timeline.map((p) => p.past!),
        x,
        y,
      )
    : null;
  const indices = Array.from({ length: Math.max(3, Math.min(N, Math.floor(w / 91) + 1)) }, (_, i) => i);
  const ix = hot ?? N - 1;
  const p = timeline[ix];
  const value = (i: number | null) => (i === null ? t.noData : n(i));
  function pick(e: React.PointerEvent<HTMLDivElement>) {
    const pos = e.clientX - e.currentTarget.getBoundingClientRect().left;
    highlight(Math.max(0, Math.min(N - 1, Math.round((pos - left) / step))));
  }
  const peak = s.best ? s.best.day - s.start : N - 1;
  const peakWidth = 18 + n(s.best?.count ?? 0).length * 7.4;
  const pin = Math.min(right - peakWidth / 2, Math.max(left + peakWidth / 2, x(peak)));
  const selected = hot !== null || !s.best ? ix : peak;
  const selectedValue = timeline[selected].count;
  const unknownEnd = x(start) - step / 2;
  const pivot = s.changeDay === undefined ? null : x(s.changeDay - s.start);
  const event = s.changeDay === undefined ? "" : t.changed + " · " + date(s.changeDay);
  const eventText = s.changeDay === undefined ? "" : "A/B · " + date(s.changeDay);
  const labelWidth = 18 + eventText.length * 6.1;
  return (
    <>
      <div
        ref={el}
        className="plot"
        role="slider"
        tabIndex={0}
        aria-label={t.dailyValues}
        aria-describedby="chart-help"
        aria-valuemin={1}
        aria-valuemax={N}
        aria-valuenow={ix + 1}
        aria-valuetext={
          (s.changes.includes(p.day) ? t.changed + " · " : "") +
          date(p.day, true) +
          " · " +
          value(p.count) +
          (compare ? " · " + t.previous + " " + value(p.past) : "")
        }
        onPointerDown={pick}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" || e.buttons === 1) pick(e);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") highlight(null);
        }}
        onPointerCancel={() => highlight(null)}
        onBlur={() => highlight(null)}
        onFocus={(e) => {
          if (e.target.matches(":focus-visible")) highlight((v) => v ?? N - 1);
        }}
        onKeyDown={(e) => {
          const keys: Record<string, number> = {
            ArrowRight: ix + 1,
            ArrowUp: ix + 1,
            ArrowLeft: ix - 1,
            ArrowDown: ix - 1,
            Home: 0,
            End: N - 1,
            PageDown: ix - 7,
            PageUp: ix + 7,
          };
          if (e.key === "Escape") highlight(null);
          else if (Object.hasOwn(keys, e.key)) {
            e.preventDefault();
            highlight(Math.max(0, Math.min(N - 1, keys[e.key])));
          }
        }}
      >
        <svg className="graph" aria-hidden width="100%" height="100%" viewBox={"0 0 " + w + " " + h}>
          <defs>
            <linearGradient id="area104" x2="0" y2="1">
              <stop stopColor="var(--accent)" stopOpacity=".33" />
              <stop offset=".65" stopColor="var(--accent)" stopOpacity=".10" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity=".012" />
            </linearGradient>
            <pattern id="dots104" width="6" height="6" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r=".75" fill="var(--accent)" opacity=".14" />
            </pattern>
            <pattern
              id="empty104"
              width="9"
              height="9"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(36)"
            >
              <path d="M0 0V9" stroke="var(--line2)" strokeWidth="2" opacity=".55" />
            </pattern>
            <filter id="glow104" x="-25%" y="-80%" width="150%" height="270%">
              <feGaussianBlur stdDeviation="3.5" />
            </filter>
          </defs>
          {[0, 1, 2, 3, 4].map((j) => (
            <g key={j}>
              <text x={left - 10} y={y((max * j) / 4) + 4} textAnchor="end">
                {n((max * j) / 4)}
              </text>
              <path
                d={"M" + left + " " + y((max * j) / 4) + "H" + right}
                stroke="var(--grid)"
                strokeDasharray={j ? "3 4" : undefined}
              />
            </g>
          ))}
          {indices.map((_, i) => {
            const day = Math.round((i * (N - 1)) / (indices.length - 1));
            return (
              <text
                key={day}
                textAnchor={i === indices.length - 1 ? "end" : i === 0 ? "start" : "middle"}
                x={x(day)}
                y={bottom + 24}
              >
                {date(s.start + day)}
              </text>
            );
          })}
          {start > 0 && (
            <g>
              <rect
                x={left}
                y={top}
                width={unknownEnd - left}
                height={bottom - top}
                fill="url(#empty104)"
              />
              <path
                d={"M" + unknownEnd + " " + top + "V" + bottom}
                stroke="var(--line2)"
                strokeDasharray="4 3"
              />
              {unknownEnd - left > 100 && (
                <text
                  className="empty-text"
                  textAnchor="middle"
                  x={(unknownEnd + left) / 2}
                  y={(top + bottom) / 2}
                >
                  {t.noData}
                </text>
              )}
            </g>
          )}
          {older && (
            <path
              d={older}
              fill="none"
              stroke="var(--prev)"
              strokeWidth="1.75"
              strokeDasharray="5 5"
              strokeLinecap="round"
            />
          )}
          {["area104", "dots104"].map((id) => (
            <path
              key={id}
              d={current + "L" + right + " " + bottom + "H" + x(start) + "Z"}
              fill={"url(#" + id + ")"}
            />
          ))}
          {s.total > 0 && (
            <path
              d={current}
              fill="none"
              filter="url(#glow104)"
              stroke="var(--accent)"
              strokeWidth="3"
              opacity=".2"
            />
          )}
          <path
            d={current}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={narrow || N === 90 ? 2 : 2.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {pivot !== null && (
            <g className="split-marker">
              <title>{event}</title>
              <path
                d={"M" + pivot + " " + (top + 4) + "V" + bottom}
                stroke="var(--violet)"
                strokeDasharray="3 4"
                strokeWidth="1.25"
                opacity=".88"
              />
              <g transform={"translate(" + pivot + " " + top + ")"}>
                <rect
                  x={-labelWidth / 2}
                  y="-14"
                  width={labelWidth}
                  height="21"
                  rx="6"
                  className="event-box"
                />
                <text textAnchor="middle" y=".5" className="event-label">
                  {eventText}
                </text>
              </g>
            </g>
          )}
          {hot !== null && (
            <path
              d={"M" + x(ix) + " " + top + "V" + bottom}
              stroke="var(--muted)"
              strokeDasharray="3 3"
            />
          )}
          {hot !== null && compare && (
            <circle
              cx={x(ix)}
              cy={y(p.past!)}
              r="4"
              fill="var(--prev)"
              stroke="var(--surface)"
              strokeWidth="2"
            />
          )}
          {selectedValue !== null && (
            <g>
              <circle cx={x(selected)} cy={y(selectedValue)} r="9" fill="var(--accent)" opacity=".19" />
              <circle
                cx={x(selected)}
                cy={y(selectedValue)}
                r="4.7"
                fill="var(--accent)"
                stroke="var(--surface)"
                strokeWidth="2"
              />
            </g>
          )}
          {hot === null && s.best && y(s.best.count!) > 27 && (
            <g transform={"translate(" + pin + " " + (y(s.best.count!) - 21) + ")"}>
              <rect
                x={-peakWidth / 2}
                y="-10.25"
                width={peakWidth}
                height="20.5"
                rx="6"
                fill="var(--selected)"
                stroke="var(--accent-stroke)"
              />
              <text textAnchor="middle" y="4" className="peak-label">
                {n(s.best.count!)}
              </text>
            </g>
          )}
        </svg>
        {hot !== null && (
          <div
            aria-hidden
            className="hover-info"
            style={{ left: Math.max(0, Math.min(w - 176, x(ix) > w / 2 ? x(ix) - 190 : x(ix) + 14)) }}
          >
            <strong>{date(p.day, true)}</strong>
            {s.changes.includes(p.day) && <small className="event-hover">{t.changed}</small>}
            <div>
              <i />
              {t.clicks}
              <b>{value(p.count)}</b>
            </div>
            {compare && (
              <div>
                <i />
                {date(p.previousDay)}
                <b>{n(p.past!)}</b>
              </div>
            )}
          </div>
        )}
      </div>
      <span id="chart-help" className="sr">
        {t.dayTip} {event}
      </span>
    </>
  );
}
export function Chart() {
  const { t, route, stats: s, range, update, date } = useAnalytics();
  const compare = route.compare && s.comparable;
  return (
    <section className="stat-card chart-card" aria-label={t.clickTitle}>
      <Metrics />
      <div className="chart-options">
        <div className="legend selected" title={t.current}>
          <i />
          {range(s.start, s.end)}
        </div>
        {compare && (
          <div className="legend older" title={t.previous}>
            <i />
            {range(s.previous, s.start)}
          </div>
        )}
        <div className="stat-spacer" />
        <button
          aria-pressed={compare}
          aria-label={t.compare}
          className="switch"
          disabled={!s.comparable}
          title={s.comparable ? t.previous : t.limited}
          onClick={() => update({ compare: !compare })}
        >
          <span>{t.compare}</span>
          <i />
        </button>
        <button
          className="chart-mode icon-btn"
          title={route.table ? t.viewGraph : t.viewTable}
          aria-label={route.table ? t.viewGraph : t.viewTable}
          onClick={() => update({ table: !route.table })}
        >
          {route.table ? <LineChart size={17} /> : <TableProperties size={17} />}
        </button>
      </div>
      {route.table ? (
        <Table />
      ) : s.measured ? (
        <Plot key={s.period + "-" + s.from + "-" + route.scope + "-" + route.link} />
      ) : (
        <div className="first-day">
          <CalendarDays size={27} />
          <h2>{t.pending}</h2>
          <p>{t.pendingBody}</p>
        </div>
      )}
      {!s.comparable && s.measured && (
        <p className="partial-note">
          <Info size={15} />
          <span>
            {t.available} <strong>{date(s.first)}</strong>. {t.limited}{" "}
            {s.from > s.start && (
              <strong>
                {s.end - s.from}/{s.period} {t.covered}.
              </strong>
            )}
          </span>
        </p>
      )}
      {!s.total && s.measured && (
        <p className="zero-note">
          <CalendarDays size={16} />
          {t.noTraffic}
        </p>
      )}
    </section>
  );
}
