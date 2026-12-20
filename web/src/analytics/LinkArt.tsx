// The crossing is drawn last so the two glass links actually interlock.
export function LinkArt() {
  return (
    <div className="stat-lu-art" aria-hidden="true">
      <svg fill="none" viewBox="217 -4 196 166" focusable="false">
        <defs>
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
          <filter id="blur" x="-60%" y="-250%" width="220%" height="600%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <clipPath id="cross">
            <rect x="-32" y="-42" width="59" height="43" />
          </clipPath>
          <g id="ring" strokeWidth="15">
            <rect x="-43" y="-22" width="86" height="44" rx="22" />
          </g>
          <g id="glass" fill="none">
            <use href="#ring" stroke="#00cbee" filter="url(#blur)" opacity=".57" />
            <use href="#ring" stroke="url(#edge)" transform="translate(-3 6)" />
            <use href="#ring" stroke="url(#ice)" />
            <rect x="-50" y="-29" width="100" height="58" rx="29" stroke="#ddffff" strokeWidth="1.25" />
            <rect x="-36" y="-15" width="72" height="30" rx="15" stroke="#8effff" strokeWidth="1.2" />
            <path d="M-42 -14Q-36 -25 -21 -25H20" stroke="white" opacity=".8" />
          </g>
        </defs>
        <g transform="translate(315 80)">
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
