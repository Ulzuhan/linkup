// The crossing is drawn last so the two glass links actually interlock.
export function LinkArt() {
  const tracks = [
    "M-8 -38H-62l-16 -16h-113",
    "M-12 -25h-77l-16 -16h-94l-14 14h-64",
    "M0 -12h-128l-13 -13h-112",
    "M0 0h-171l-11 11h-120",
    "M0 13h-90l-14 14h-92l-12 12h-44",
    "M0 27h-65l-24 24h-83",
    "M-157 15h-43l-16 -16h-40",
  ];
  return (
    <div className="lu-art" aria-hidden="true">
      <svg viewBox="0 0 630 158" focusable="false">
        <defs>
          <linearGradient id="trace">
            <stop stopColor="#30dbee" stopOpacity="0" />
            <stop offset=".64" stopColor="#40dbef" stopOpacity=".85" />
            <stop offset="1" stopColor="#a0fbff" />
          </linearGradient>
          <linearGradient id="ice" x1="0" y1="0" x2=".25" y2="1">
            <stop stopColor="#e5ffff" />
            <stop offset=".15" stopColor="#81ffff" />
            <stop offset=".48" stopColor="#21e4f2" />
            <stop offset="1" stopColor="#0594ce" />
          </linearGradient>
          <linearGradient id="edge">
            <stop stopColor="#08679b" />
            <stop offset=".35" stopColor="#0eabd0" />
            <stop offset=".6" stopColor="#032f67" />
            <stop offset="1" stopColor="#117fb6" />
          </linearGradient>
          <radialGradient id="spark">
            <stop stopColor="white" />
            <stop offset=".26" stopColor="#4cf4ff" />
            <stop offset="1" stopColor="#13d9ff" stopOpacity="0" />
          </radialGradient>
          <filter id="blur" x="-60%" y="-250%" width="220%" height="600%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <clipPath id="cross">
            <rect x="-32" y="-42" width="59" height="43" />
          </clipPath>
          <g id="ring" strokeWidth="15">
            <rect x="-43" y="-22" width="86" height="44" rx="22" />
          </g>
          <g id="glass">
            <use
              href="#ring"
              stroke="#00cbee"
              filter="url(#blur)"
              opacity=".57"
            />
            <use href="#ring" stroke="url(#edge)" transform="translate(-3 6)" />
            <use href="#ring" stroke="url(#ice)" />
            <rect
              x="-50"
              y="-29"
              width="100"
              height="58"
              rx="29"
              stroke="#ddffff"
              strokeWidth="1.25"
            />
            <rect
              x="-36"
              y="-15"
              width="72"
              height="30"
              rx="15"
              stroke="#8effff"
              strokeWidth="1.2"
            />
            <path d="M-42 -14Q-36 -25 -21 -25H20" stroke="white" opacity=".8" />
          </g>
        </defs>
        <g transform="translate(315 80)">
          {[1, -1].map((sign) => (
            <g
              key={sign}
              transform={"scale(" + sign + " 1)"}
              strokeWidth=".9"
              stroke="url(#trace)"
            >
              {tracks.map((d, i) => (
                <path key={d} d={d} opacity={i % 3 === 0 ? 0.38 : 0.7} />
              ))}
              {[
                [-89, -25],
                [-141, -25],
                [-171, 0],
                [-104, 27],
                [-65, 27],
                [-78, -54],
                [-213, -27],
              ].map(([x, y], i) => (
                <g
                  key={x}
                  transform={"translate(" + x + " " + y + ")"}
                  stroke="none"
                >
                  <circle
                    r={i % 2 ? 4 : 7}
                    fill="url(#spark)"
                    className={i % 2 ? "" : "lu-glint"}
                  />
                  <circle r="1.45" fill="#edffff" />
                </g>
              ))}
            </g>
          ))}
          <ellipse
            cy="60"
            rx="86"
            ry="3"
            fill="#1ce4ff"
            stroke="none"
            opacity=".65"
            filter="url(#blur)"
          />
          <g transform="translate(0 -6) rotate(-34)">
            <use href="#glass" x="-31" />
            <use href="#glass" x="31" />
            <g clipPath="url(#cross)">
              <use href="#glass" x="-31" />
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}
