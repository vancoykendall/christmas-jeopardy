import { isFestiveTheme, type DisplayThemeId } from "@/styles/themes";

export type AppRouteKind = "board" | "host" | "buzzer";

const ROUTE_PREFIX: Record<AppRouteKind, string> = {
  board: "Board",
  host: "Host Desk",
  buzzer: "Buzzer",
};

const CHRISTMAS_SVGS: Record<AppRouteKind, string> = {
  // TV Board: Deep pine rounded badge with gold border, Christmas tree & golden star
  board: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <rect x="2" y="2" width="60" height="60" rx="14" fill="#0a3a22" stroke="#eeb42f" stroke-width="4"/>
    <rect x="27" y="45" width="10" height="9" rx="2" fill="#78350f"/>
    <polygon points="32,27 14,47 50,47" fill="#15803d"/>
    <polygon points="32,19 18,37 46,37" fill="#199446"/>
    <polygon points="32,8 34.8,14.2 41.5,14.8 36.4,19.2 38,25.8 32,22.2 26,25.8 27.6,19.2 22.5,14.8 29.2,14.2" fill="#eeb42f"/>
    <circle cx="26" cy="34" r="2.6" fill="#dc2626"/>
    <circle cx="38" cy="41" r="2.6" fill="#f9d16b"/>
    <circle cx="24" cy="43" r="2.4" fill="#f9d16b"/>
  </svg>`,
  // Host Desk: Rich crimson rounded badge with gold border & host crown
  host: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <rect x="2" y="2" width="60" height="60" rx="14" fill="#8e171b" stroke="#eeb42f" stroke-width="4"/>
    <path d="M14 44 L18 22 L27 31 L32 17 L37 31 L46 22 L50 44 Z" fill="#eeb42f" stroke="#fff8e7" stroke-width="1.8" stroke-linejoin="round"/>
    <rect x="14" y="46" width="36" height="5" rx="2.5" fill="#f9d16b"/>
    <circle cx="32" cy="15" r="3" fill="#fff8e7"/>
    <circle cx="17" cy="20" r="2.5" fill="#fff8e7"/>
    <circle cx="47" cy="20" r="2.5" fill="#fff8e7"/>
  </svg>`,
  // Phone Buzzer: Tactile red buzzer button with gold rim & white bell
  buzzer: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <circle cx="32" cy="32" r="29" fill="#c81e32" stroke="#eeb42f" stroke-width="4.5"/>
    <path d="M32 15 C24 15 20 21 20 29 L20 37 L16 42 L48 42 L44 37 L44 29 C44 21 40 15 32 15 Z" fill="#fff8e7"/>
    <path d="M27 45 A5 5 0 0 0 37 45 Z" fill="#f9d16b"/>
  </svg>`,
};

const JEOPARDY_SVGS: Record<AppRouteKind, string> = {
  // TV Board: Studio cobalt rounded badge with warm brass border, mini grid & bold gold $
  board: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <rect x="2" y="2" width="60" height="60" rx="12" fill="#163087" stroke="#e5b53a" stroke-width="4"/>
    <rect x="10" y="11" width="13" height="9" rx="2" fill="#0d1845"/>
    <rect x="25.5" y="11" width="13" height="9" rx="2" fill="#0d1845"/>
    <rect x="41" y="11" width="13" height="9" rx="2" fill="#0d1845"/>
    <rect x="10" y="23" width="13" height="9" rx="2" fill="#10246b"/>
    <rect x="25.5" y="23" width="13" height="9" rx="2" fill="#10246b"/>
    <rect x="41" y="23" width="13" height="9" rx="2" fill="#10246b"/>
    <rect x="10" y="35" width="44" height="18" rx="3" fill="#0a1540" opacity="0.6"/>
    <text x="32" y="51" text-anchor="middle" font-family="Impact, Arial Black, sans-serif" font-size="25" font-weight="900" fill="#f2cb5e">$</text>
  </svg>`,
  // Host Desk: Studio cobalt rounded badge with warm brass border & gold host crown
  host: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <defs>
      <linearGradient id="jh" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1d3c9e"/>
        <stop offset="100%" stop-color="#10246b"/>
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="12" fill="url(#jh)" stroke="#e5b53a" stroke-width="4"/>
    <path d="M14 44 L18 22 L27 31 L32 17 L37 31 L46 22 L50 44 Z" fill="#e5b53a" stroke="#f4f7ff" stroke-width="1.8" stroke-linejoin="round"/>
    <rect x="14" y="46" width="36" height="5" rx="2.5" fill="#f2cb5e"/>
    <circle cx="32" cy="15" r="3" fill="#f4f7ff"/>
    <circle cx="17" cy="20" r="2.5" fill="#f4f7ff"/>
    <circle cx="47" cy="20" r="2.5" fill="#f4f7ff"/>
  </svg>`,
  // Phone Buzzer: Studio cobalt circular buzzer button with warm brass rim & soft white bell
  buzzer: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <circle cx="32" cy="32" r="29" fill="#1b3896" stroke="#e5b53a" stroke-width="4.5"/>
    <path d="M32 15 C24 15 20 21 20 29 L20 37 L16 42 L48 42 L44 37 L44 29 C44 21 40 15 32 15 Z" fill="#f4f7ff"/>
    <path d="M27 45 A5 5 0 0 0 37 45 Z" fill="#f2cb5e"/>
  </svg>`,
};

export function getRouteTitle(route: AppRouteKind, isFestive: boolean): string {
  return `${ROUTE_PREFIX[route]} · ${isFestive ? "Christmas Jeopardy" : "Jeopardy!"}`;
}

export function applyRouteFavicon(route: AppRouteKind, theme?: DisplayThemeId | null): void {
  const resolvedTheme =
    theme ??
    (typeof document !== "undefined"
      ? (document.documentElement.dataset.theme as DisplayThemeId | undefined)
      : undefined);
  const isFestive = isFestiveTheme(resolvedTheme);
  const svg = isFestive ? CHRISTMAS_SVGS[route] : JEOPARDY_SVGS[route];
  document.title = getRouteTitle(route, isFestive);

  const href = `data:image/svg+xml,${encodeURIComponent(svg.replace(/\s+/g, " ").trim())}`;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.type = "image/svg+xml";
  link.href = href;
}
