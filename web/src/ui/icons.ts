/** Inline stroke icons (24x24, currentColor) — no icon font, no network. */
const svg = (d: string, extra = "") =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;

export const ic = {
  back: svg(`<path d="M15 5l-7 7 7 7"/>`),
  home: svg(`<circle cx="12" cy="12" r="7"/>`),
  recents: svg(`<rect x="5" y="5" width="14" height="14" rx="2.5"/>`),
  rotate: svg(`<path d="M4 12a8 8 0 0113.7-5.6L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 01-13.7 5.6L4 15"/><path d="M4 20v-5h5"/>`),
  volUp: svg(`<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11"/>`),
  volDown: svg(`<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M16 12h5"/>`),
  power: svg(`<path d="M12 3v8"/><path d="M6.3 7.2a8 8 0 1011.4 0"/>`),
  camera: svg(`<path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>`),
  fit: svg(`<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>`),
  actual: svg(`<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/><rect x="9" y="9" width="6" height="6" rx="1"/>`),
  expand: svg(`<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>`),
  panel: svg(`<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M14.5 4.5v15"/>`),
  upload: svg(`<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1.5 1.5 0 001.5 1.5h13A1.5 1.5 0 0020 19v-3"/>`),
  play: svg(`<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>`),
  trash: svg(`<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/>`),
  bolt: svg(`<path d="M13 2L4 14h7l-1 8 9-12h-7z" fill="currentColor" stroke="none"/>`, ""),
  cpu: svg(`<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 2v3M14 2v3M10 19v3M14 19v3M2 10h3M2 14h3M19 10h3M19 14h3"/>`),
  lock: svg(`<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 118 0v3"/>`),
  phone: svg(`<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>`),
  layers: svg(`<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>`),
  check: svg(`<path d="M20 6L9 17l-5-5"/>`),
  theme: svg(`<path d="M12 3a9 9 0 100 18z" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="9"/>`),
  down: svg(`<path d="M6 9l6 6 6-6"/>`),
  refresh: svg(`<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>`),
};

/** The Emuldroid mark (also public/brand.svg). */
let logoSeq = 0;
export const logo = (size = 30, id = `wdg${logoSeq++}`) => `<svg class="logo" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3ee8a0"/><stop offset=".55" stop-color="#38b6ff"/><stop offset="1" stop-color="#8b7bff"/></linearGradient></defs>
  <rect width="48" height="48" rx="13" fill="url(#${id})"/>
  <rect x="14" y="8" width="20" height="32" rx="5" fill="#0a0f1a"/>
  <path d="M21.2 18.2v11.6l9.3-5.8z" fill="url(#${id})"/>
  <rect x="21" y="35.2" width="6" height="1.8" rx=".9" fill="#2a3448"/>
</svg>`;
