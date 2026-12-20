import { useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Split,
  Info,
  History,
  CircleHelp,
  Archive,
  FlaskConical,
} from "lucide-react";
import { breakdown, share, lifetime, shortURL, type LinkData, type Split as Stage } from "./analytics";
import { useAnalytics } from "./model";
import { Logo } from "./Visuals";

const palette = [
  "var(--accent)",
  "var(--violet)",
  "var(--amber)",
  "var(--green)",
  "var(--red)",
  "var(--blue)",
];
const color = (i: number) => palette[i % palette.length];
function Ring({ data, selected }: { data: Stage; selected: number | null }) {
  const { n, t } = useAnalytics();
  const center = selected === null ? data.total : data.rows[selected].clicks;
  const label = selected === null ? t.clicks : t.variant + " " + data.rows[selected].name;
  const nonempty = data.rows.filter((r) => r.clicks > 0).length;
  const len = 2 * Math.PI * 59;
  let start = 0;
  return (
    <div className="stat-ring" aria-hidden="true">
      <svg viewBox="0 0 140 140">
        <defs>
          {data.rows.map((_, j) => (
            <linearGradient id={"slice-" + j} key={j} x1="0" y1="0" x2="1" y2="1">
              <stop stopColor={color(j)} />
              <stop offset="1" stopColor={"color-mix(in srgb," + color(j) + " 72%, var(--surface))"} />
            </linearGradient>
          ))}
        </defs>
        <circle
          r="47"
          cx="70"
          cy="70"
          stroke="var(--line2)"
          strokeWidth="2.5"
          strokeDasharray=".8 4.12"
          fill="none"
        />
        {!data.total && (
          <circle r="59" cx="70" cy="70" stroke="var(--line2)" strokeWidth="13" fill="none" />
        )}
        {data.rows.map((v, i) => {
          if (!v.clicks) return null;
          const frac = v.clicks / data.total;
          const gap = nonempty > 1 ? Math.min((len * frac) / 3, 4.3) : 0;
          const arc = Math.max(0, len * frac - gap);
          const rot = start * 360 - 90 + (180 * gap) / len;
          start += frac;
          return (
            <circle
              key={i}
              cx="70"
              cy="70"
              r="59"
              stroke={"url(#slice-" + i + ")"}
              strokeWidth={selected === i ? 17 : 13}
              opacity={selected === null || selected === i ? 1 : 0.28}
              strokeDasharray={arc + " " + (len - arc)}
              fill="none"
              transform={"rotate(" + rot + " 70 70)"}
            />
          );
        })}
      </svg>
      <span>
        <strong>{n(center)}</strong>
        <small>{label}</small>
      </span>
    </div>
  );
}
function Distribution({ data }: { data: Stage }) {
  const { t, n, pct, lang } = useAnalytics();
  const [pinned, pin] = useState<number | null>(null);
  const [hover, light] = useState<number | null>(null);
  const active = hover ?? pinned;
  const cap =
    data.from >= data.until
      ? t.pending
      : data.total === 0
        ? t.noSample
        : data.total < 30
          ? t.lowSample
          : t.trafficNote;
  return (
    <>
      <div className="split-graphic">
        <Ring data={data} selected={active} />
        <div className="legend-table">
          <div className="column-names">
            <span>{t.variant}</span>
            <span>{t.actual}</span>
            <span>{t.expected}</span>
          </div>
          {data.rows.map((v, i) => {
            const real = pct(share(v.clicks, data.total));
            return (
              <button
                key={v.name}
                className={"variant-row" + (active === i ? " emphasis" : "")}
                aria-pressed={pinned === i}
                title={n(v.clicks) + " " + (v.clicks === 1 ? t.singular : t.plural)}
                onClick={(e) => {
                  e.currentTarget.focus({ preventScroll: true });
                  pin(pinned === i ? null : i);
                  light(null);
                }}
                onMouseEnter={() => {
                  if (window.matchMedia("(hover:hover)").matches) light(i);
                }}
                onMouseLeave={() => light(null)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    light(null);
                    pin(null);
                  }
                }}
              >
                <span>
                  <i style={{ background: color(i) }} />
                  <span className="sr">{t.variant} </span>
                  {v.name}
                </span>
                <b>
                  <span className="sr">
                    {n(v.clicks)} {v.clicks === 1 ? t.singular : t.plural}, {t.actual}{" "}
                  </span>
                  {real}
                </b>
                <span>
                  <span className="sr">{t.expected} </span>
                  {pct(v.weight)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <p className={"test-note " + (data.total < 30 ? "caution" : "")} lang={lang}>
        <Info size={14} />
        {cap}
      </p>
    </>
  );
}

function LifetimeBreakdown({ item }: { item: LinkData }) {
  const { t, n } = useAnalytics();
  const life = lifetime(item);
  return (
    <div className="lifetime">
      <h3>
        <History size={16} />
        {t.openHist}
      </h3>
      <dl>
        {(
          [
            [t.activeClicks, life.active],
            [t.oldClicks, life.archived],
            [t.normalClicks, life.other],
            [t.lifetime, life.total],
          ] as const
        ).map(([name, v]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{n(v)}</dd>
          </div>
        ))}
      </dl>
      <p className="test-note">
        <Info size={14} />
        {t.byName}
      </p>
    </div>
  );
}
function Retired({ item, previous }: { item: LinkData; previous: Stage[] }) {
  const [id, setID] = useState<number | null>(null);
  const old = previous.find((p) => p.revision === id) ?? previous.at(-1);
  const { t, range, n, pct, stats: s, update } = useAnalytics();
  return (
    <section className="stat-card archive">
      <header className="stat-card-title">
        <h2>
          <Archive />
          {t.oldConfig}
        </h2>
      </header>
      {previous.length > 1 && (
        <select
          aria-label={t.revision}
          className="split-choice"
          value={old?.revision}
          onChange={(e) => setID(Number(e.target.value))}
        >
          {previous.map((x) => (
            <option key={x.revision} value={x.revision}>
              {t.revision} {x.revision} · {range(x.from, x.until)} · {n(x.total)}
            </option>
          ))}
        </select>
      )}
      {old ? (
        <div className="retired-block">
          <p>
            <b>{range(old.from, old.until)}</b>
            <span>
              {n(old.total)} {old.total === 1 ? t.singular : t.plural}
            </span>
          </p>
          <table>
            <thead>
              <tr>
                <th>{t.variant}</th>
                <th>{t.clicks}</th>
                <th>{t.actual}</th>
                <th>{t.expected}</th>
              </tr>
            </thead>
            <tbody>
              {old.rows.map((v) => (
                <tr key={v.name}>
                  <th scope="row">{v.name}</th>
                  <td>{n(v.clicks)}</td>
                  <td>{pct(share(v.clicks, old.total))}</td>
                  <td>{pct(v.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="outside">
          <span>{s.measured ? t.noEarlierSplit : t.noData}</span>
          {s.period !== 90 && s.measured && (
            <button
              className="text-link"
              data-focus="past"
              onClick={() => {
                update({ period: 90 });
                document.querySelector(".chart-card")?.scrollIntoView({ block: "start" });
              }}
            >
              {t.see90}
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      )}
      <LifetimeBreakdown item={item} />
    </section>
  );
}
export function Experiment() {
  const { t, stats: s, experiment: link, dialog, openLink, range, libraryURL, date } = useAnalytics();
  const item = s.current ?? link;
  const stages = item ? breakdown(item, s) : [];
  const current = stages.find((k) => k.current);
  const prior = stages.filter((k) => !k.current);
  const retired = s.hasPrior;
  return (
    <>
      {(!retired || current) && (
        <section className="stat-card experiment" aria-label={t.tests}>
          <header className="stat-card-title">
            <h2>
              <Split />
              {t.tests}
            </h2>
            {link && !s.current ? (
              <button className="text-link" data-focus="see-test" onClick={() => openLink(link)}>
                {t.openExp}
                <ArrowRight size={15} />
              </button>
            ) : (
              <button className="help" aria-label={t.methodology} onClick={() => dialog("info")}>
                <CircleHelp size={18} />
              </button>
            )}
          </header>
          {current && item ? (
            <div className="ab-inner">
              {!s.current ? (
                <button
                  title={t.chooseExp}
                  className="choose-ab"
                  onClick={() => dialog("tests")}
                  data-focus="pick-test"
                >
                  <Logo link={item} />
                  <span>
                    <span className="sr">{t.chooseExp} · </span>
                    {item.title}
                    <small>
                      {current.from < current.until && current.from > s.from
                        ? t.since + " " + date(current.from)
                        : shortURL(item)}
                    </small>
                  </span>
                  <ChevronDown size={17} />
                </button>
              ) : (
                <div className="ab-range">
                  <b>{t.currentConfig}</b>
                  <span>
                    {current.from < current.until ? range(current.from, current.until) : t.noData}
                  </span>
                </div>
              )}
              <Distribution
                data={current}
                key={[item.id, current.revision, s.period, s.first].join("-")}
              />
              {s.current && s.current.lifetime > 0 && !retired && (
                <LifetimeBreakdown item={s.current} />
              )}
            </div>
          ) : (
            <div className="stat-empty">
              <FlaskConical size={25} />
              <p>{s.current ? t.inactive : t.emptyAB}</p>
              <a className="text-link" href={libraryURL}>
                {t.myLinks}
                <ArrowRight size={15} />
              </a>
            </div>
          )}
        </section>
      )}
      {retired && s.current && <Retired item={s.current} previous={prior} />}
    </>
  );
}
