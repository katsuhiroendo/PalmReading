// 線画アイコン（いろこころ の絵カードと同じ描き方）
const ICONS = {
    sun: '<circle cx="32" cy="32" r="11"/><path d="M32 8v8M32 48v8M8 32h8M48 32h8M15 15l6 6M43 43l6 6M15 49l6-6M43 21l6-6"/>',
    cloud: '<path d="M18 44h30a9 9 0 0 0 0-18a13 13 0 0 0-25-3a10 10 0 0 0-5 21z"/>',
    rain: '<path d="M18 36h30a9 9 0 0 0 0-18a13 13 0 0 0-25-3a10 10 0 0 0-5 21z"/><path d="M22 44l-3 8M33 44l-3 8M44 44l-3 8"/>',
    rainbow: '<path d="M10 44a22 22 0 0 1 44 0M17 44a15 15 0 0 1 30 0M24 44a8 8 0 0 1 16 0"/><path d="M6 48h12M46 48h12"/>',
    book: '<path d="M32 18c-6-4-14-5-22-4v32c8-1 16 0 22 4c6-4 14-5 22-4V14c-8-1-16 0-22 4z"/><path d="M32 18v32"/>',
    tea: '<path d="M14 26h30v10a15 15 0 0 1-30 0z"/><path d="M44 29h4a6 6 0 0 1 0 12h-6M10 54h40"/><path d="M24 20c0-4 4-4 4-8M32 20c0-4 4-4 4-8"/>',
    letter: '<rect x="10" y="18" width="44" height="30" rx="2"/><path d="M10 20l22 16l22-16"/><path d="M29 40c0-3 3-4 3-1c0-3 3-2 3 1c0 3-3 4-3 6c0-2-3-3-3-6z"/>',
    sketch: '<rect x="14" y="10" width="34" height="44" rx="2"/><path d="M18 10V6M26 10V6M34 10V6M42 10V6"/><path d="M22 40c6-12 10 4 18-10"/><path d="M50 30l6-6l3 3l-6 6z"/>',
    bird: '<path d="M10 34c8-2 14 2 18 8c4-10 12-18 26-18c-6 4-8 10-10 16c-4 10-16 12-24 6"/><path d="M28 42c-6 0-12-2-18-8"/><circle cx="46" cy="27" r="1"/>',
    cat: '<path d="M20 52c-4-8-2-18 4-24l-2-12l8 7c3-1 6-1 8 0l8-7l-2 12c6 6 8 16 4 24z"/><path d="M27 33h0M37 33h0M30 38l2 2l2-2"/><path d="M44 50c8 0 12-6 8-12"/>',
    star: '<path d="M32 10l6 14l15 1l-11 10l4 15l-14-8l-14 8l4-15l-11-10l15-1z"/><path d="M8 54l8-6M50 12l4-3"/>',
    moon: '<path d="M40 12a20 20 0 1 0 12 32a16 16 0 0 1-12-32z"/><path d="M48 14v6M45 17h6"/>',
    glass: '<path d="M20 14h24l-3 38a3 3 0 0 1-3 3H26a3 3 0 0 1-3-3z"/><path d="M21 24h22"/><circle cx="29" cy="34" r="2"/><circle cx="35" cy="42" r="1.6"/><circle cx="31" cy="47" r="1.3"/><path d="M38 14l6-6"/>',
    cup: '<path d="M16 22h28v14a14 14 0 0 1-28 0z"/><path d="M44 25h3a6 6 0 0 1 0 12h-4"/><path d="M12 54h36"/><path d="M22 30h16"/>',
    drop: '<path d="M32 8c10 13 16 21 16 30a16 16 0 0 1-32 0c0-9 6-17 16-30z"/><path d="M25 40a7 7 0 0 0 7 7"/>',
    lamp: '<path d="M24 12h16l-2 6H26z"/><path d="M22 18h20v22a10 10 0 0 1-20 0z"/><path d="M32 26c3 3 3 7 0 9c-3-2-3-6 0-9z"/><path d="M32 8v4M26 54h12M32 50v4"/>',
    leaf: '<path d="M14 50C14 26 28 12 52 12c0 24-14 38-38 38z"/><path d="M14 50L40 24M24 40h10M30 34v-8"/>',
    candle: '<rect x="24" y="26" width="16" height="26" rx="2"/><path d="M32 26v-5"/><path d="M32 8c5 6 4 11 0 12c-4-1-5-6 0-12z"/><path d="M18 52h28"/>',
    chat: '<path d="M10 16h28v18H22l-8 6v-6h-4z"/><path d="M42 26h12v16h-4v6l-7-6H30v-4"/>',
    wave: '<path d="M6 26c6-6 12-6 18 0s12 6 18 0s12-6 16-2"/><path d="M6 38c6-6 12-6 18 0s12 6 18 0s12-6 16-2"/><path d="M6 50c6-6 12-6 18 0s12 6 18 0s12-6 16-2"/>',
    clock: '<circle cx="32" cy="34" r="20"/><path d="M32 22v12l8 6"/><path d="M26 10h12"/>',
    music: '<path d="M24 46V14l26-6v32"/><circle cx="18" cy="46" r="6"/><circle cx="44" cy="40" r="6"/><path d="M24 22l26-6"/>',
    heart: '<path d="M32 52C14 40 8 30 12 20c4-8 14-8 20 0c6-8 16-8 20 0c4 10-2 20-20 32z"/>',
    map: '<path d="M8 16l14-6l20 6l14-6v38l-14 6l-20-6l-14 6z"/><path d="M22 10v38M42 16v38"/>',
    camera: '<rect x="8" y="20" width="48" height="30" rx="4"/><path d="M22 20l4-8h12l4 8"/><circle cx="32" cy="35" r="9"/>',
    charm: '<path d="M18 18h28v34a14 8 0 0 1-28 0z"/><path d="M26 10c0-4 12-4 12 0v8"/><path d="M26 30h12M26 38h12"/>',
    key: '<circle cx="20" cy="32" r="10"/><path d="M30 32h26M48 32v8M54 32v6"/>',
    sprout: '<path d="M32 54V30"/><path d="M32 34c-12 0-18-8-18-18c12 0 18 8 18 18z"/><path d="M32 30c0-10 6-16 16-16c0 10-6 16-16 16z"/><path d="M20 54h24"/>',
    ring: '<circle cx="32" cy="38" r="16"/><path d="M24 14l8-6l8 6l-8 8z"/>',
    mountain: '<path d="M4 52l18-28l10 14l8-10l20 24z"/><path d="M18 30l4 2l4-2"/><circle cx="48" cy="14" r="5"/>',
    city: '<path d="M8 54V30h12v24M20 54V16h14v38M34 54V24h12v30M46 54V36h10v18"/><path d="M25 24h4M25 32h4M25 40h4M38 32h4M38 40h4"/>',
    bouquet: '<circle cx="24" cy="20" r="7"/><circle cx="38" cy="16" r="7"/><circle cx="34" cy="30" r="6"/><path d="M26 36l6 20l6-20M22 34l10 6l10-6"/>',
  };

// 手相用に追加したアイコン
Object.assign(ICONS, {
  hand: '<path d="M22 54c-6-6-10-14-10-20l2-4c2-2 5-1 6 2l4 8V14a3 3 0 0 1 6 0v18V10a3 3 0 0 1 6 0v22V13a3 3 0 0 1 6 0v21V19a3 3 0 0 1 6 0v21c0 8-4 14-10 14z"/>',
  compass: '<circle cx="32" cy="32" r="22"/><path d="M40 24l-5 11l-11 5l5-11z"/><circle cx="32" cy="32" r="1.5"/>',
  seed: '<path d="M32 54c-10-6-14-16-10-26c4 4 9 8 10 14c1-6 6-10 10-14c4 10 0 20-10 26z"/><path d="M32 54V36"/>',
  coin: '<circle cx="32" cy="32" r="20"/><circle cx="32" cy="32" r="13"/><path d="M28 27h8M28 37h8M32 22v20"/>',
  house: '<path d="M10 30L32 12l22 18"/><path d="M16 26v26h32V26"/><path d="M27 52V38h10v14"/>',
  people: '<circle cx="22" cy="22" r="7"/><circle cx="42" cy="22" r="7"/><path d="M10 50c0-9 5-15 12-15s12 6 12 15M30 50c0-9 5-15 12-15s12 6 12 15"/>',
  sparkle: '<path d="M32 8l5 19l19 5l-19 5l-5 19l-5-19l-19-5l19-5z"/>',
  calendar: '<rect x="10" y="14" width="44" height="40" rx="4"/><path d="M10 26h44M22 8v10M42 8v10M20 36h6M30 36h6M40 36h4M20 44h6M30 44h6"/>',
  pen: '<path d="M14 50l4-14l26-26l10 10l-26 26z"/><path d="M38 16l10 10M18 36l10 10"/>',
  path: '<path d="M14 54c0-10 10-12 18-16s14-10 10-18s-14-6-12-12"/><circle cx="14" cy="54" r="3"/><circle cx="30" cy="8" r="3"/>',
});

export function icon(name) {
  return `<svg viewBox="0 0 64 64" class="icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.sparkle}</svg>`;
}
export const ICON_NAMES = Object.keys(ICONS);
