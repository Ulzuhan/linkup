import { Globe2, Code2 } from "lucide-react";

// Draw icons locally to avoid disclosing destinations to third parties.
function glyph(name: string) {
  switch (name) {
    case "figma":
      return (
        <>
          <path fill="#f24e1e" d="M12 1H8.3a3.67 3.67 0 0 0 0 7.34H12z" />
          <path fill="#ff7262" d="M12 1h3.7a3.67 3.67 0 0 1 0 7.34H12z" />
          <path fill="#a259ff" d="M12 8.33H8.3a3.67 3.67 0 0 0 0 7.34H12z" />
          <circle fill="#1abcfe" cx="15.67" cy="12" r="3.67" />
          <path fill="#0acf83" d="M12 15.66H8.3a3.67 3.67 0 1 0 3.7 3.67z" />
        </>
      );
    case "drive":
      return (
        <>
          <path fill="#ffba00" d="M8.7 2.8h6.7l8.25 14.3h-6.7z" />
          <path fill="#0066da" d="M.4 17.1l3.3 5.5h16.6l3.3-5.5-3.3-5.6H3.7z" />
          <path fill="#00ac47" d="M.4 17.1 8.7 2.8h6.7L3.7 22.6z" />
          <path fill="#2684fc" d="m3.7 22.6 3.35-5.5h9.9l3.35 5.5z" />
          <path fill="#4285f4" d="M7 17h10l3.3 5.6H3.7z" />
          <path fill="#00662e" d="M.4 17.1h6.5l-3.2 5.5z" />
          <path fill="#ea4335" d="M23.6 17.1H17l3.3 5.5z" />
          <path fill="#00832d" d="M8.7 2.8H15.4L12 8.5z" />
          <path fill="var(--mark-fill)" d="M7.1 17.1h9.8L12 8.5z" />
        </>
      );
    case "notion":
      return (
        <>
          <path
            fill="white"
            stroke="#161616"
            strokeWidth="1.35"
            strokeLinejoin="round"
            d="m2 3.1 15-1.2 5 3.5v15.7L7 22.3l-5-4Z"
          />
          <path
            fill="none"
            stroke="#161616"
            strokeWidth="1.3"
            d="m2.1 3.4 4.6 3.5 14.9-1M6.8 6.9v15"
          />
          <path
            fill="#161616"
            d="m8.5 9.2 4-.4 5 7V9.7l-1.2-.2v-.9l3.8-.3v.9L19 9.6v9.5l-2.1.3-5.7-7.6v6.6l1.5.2v.9l-4.1.3v-.9l1.1-.3V10l-1.2-.1z"
          />
        </>
      );
    case "youtube":
      return (
        <>
          <rect fill="#ff1736" x=".4" y="4" width="23.2" height="16" rx="4.6" />
          <path fill="white" d="M10 8.1v7.8L16.7 12z" />
        </>
      );
    case "dropbox":
      return (
        <path
          fill="currentColor"
          d="m6 1 6 3.8-6 3.9-6-3.9zm12 0 6 3.8-6 3.9-6-3.9zM6 8.7l6 3.8-6 3.9-6-3.9zm12 0 6 3.8-6 3.9-6-3.9zm-6 7.1 6 3.7-6 3.9-6-3.9z"
        />
      );
    case "spotify":
      return (
        <>
          <circle cx="12" cy="12" r="11" fill="#1ed760" />
          <path
            d="M5 9q7-2.4 14 1M6 12.3q6-1.9 12 1m-11 2.1q5-1.5 10 .9"
            stroke="#0a141c"
            strokeWidth="1.7"
            strokeLinecap="round"
            fill="none"
          />
        </>
      );
    case "forms":
      return (
        <>
          <path d="M5 1h10l5 5v17H5z" fill="#9665ed" />
          <path d="M15 1v5h5" fill="#ccafff" />
          <path
            stroke="white"
            strokeWidth="1.36"
            d="M7.6 10h1.1m2 0H17m-9.4 4h1.1m2 0H17m-9.4 4h1.1m2 0H17"
          />
        </>
      );
    case "framer":
      return <path fill="currentColor" d="M5 1h14v7H5v8l7 7v-7h7L5 1z" />;
    case "linear":
      return (
        <>
          <circle cx="12" cy="12" r="11" fill="#818cf8" />
          <path d="m1 11 12 12M3 8l14 14M5 5l15 15" stroke="var(--mark-fill)" strokeWidth="1.5" />
        </>
      );
    case "calendar":
      return (
        <>
          <rect fill="#4185ed" x="1" y="1" width="22" height="22" rx="4" />
          <rect x="4" y="5" width="16" height="14" fill="white" />
          <path
            stroke="#4185ed"
            fill="none"
            strokeWidth="1.4"
            d="M7 9q4-2 4 1t-2.5 2q2.5 0 2.5 2t-4 1m6-5 2.8-2v8"
          />
        </>
      );
  }
}
export function Logo({ name, dest }: { name: string; dest: string }) {
  if (name === "web") {
    let host = "";
    try {
      host = new URL(dest).hostname.replace(/^www\./, "");
    } catch {}
    if (/^[a-z0-9]/.test(host)) {
      let hash = 0;
      for (const c of host) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
      const tone = ["blue", "purple", "lime", "rose", "orange", "teal", "indigo"][hash % 7];
      return (
        <span aria-hidden="true" className={"logo initial " + tone}>
          {host[0].toUpperCase()}
        </span>
      );
    }
  }
  return (
    <span className={"logo logo-" + name} aria-hidden="true">
      {name === "github" ? (
        <Code2 />
      ) : name === "web" ? (
        <Globe2 />
      ) : (
        <svg viewBox="0 0 24 24" width={22} height={22}>
          {glyph(name)}
        </svg>
      )}
    </span>
  );
}
