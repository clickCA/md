// @ts-check
/**
 * md app icon artwork — shared by the Android prebuild plugin
 * (withAndroidIconVariants.js) and the asset generator script so every accent
 * variant, the adaptive foreground and the monochrome themed icon are all
 * drawn from one vector source.
 *
 * The character is the approved design: a friendly note sheet with a serif
 * "md" wordmark, a ribbon bookmark, blush ticks and a pencil drawing a looping
 * underline on a dark tile. The accent colours come from
 * src/theme/accents.json, so the launcher icon always matches the theme colour
 * picked in the app. The tile itself stays dark for every accent.
 */
const { accents, default: defaultAccentId } = require('../src/theme/accents.json');
const WORDMARK_PATH = require('./iconWordmark');

const INK = '#101828';
const FERRULE = '#dce6f2';
const ADAPTIVE_TRANSFORM = 'translate(512 512) scale(0.65) translate(-543 -532)';

const DENSITY_SIZES = /** @type {const} */ ({
  mdpi: 48,
  hdpi: 72,
  xhdpi: 96,
  xxhdpi: 144,
  xxxhdpi: 192,
});

const FOREGROUND_SIZES = /** @type {const} */ ({
  mdpi: 108,
  hdpi: 162,
  xhdpi: 216,
  xxhdpi: 324,
  xxxhdpi: 432,
});

/** @typedef {typeof accents[number]} Accent */

/** Launcher alias class for an accent, e.g. "blue" -> "IconBlue". */
function aliasName(id) {
  return `Icon${id.replace(/^[a-z]/, (c) => c.toUpperCase())}`;
}

/** @param {Accent} accent */
function palette(accent) {
  return {
    accent: accent.darkPrimary,
    bright: accent.icon.bright,
    deep: accent.icon.deep,
    line: accent.icon.line,
    paper: accent.icon.paper,
    wood: accent.icon.wood,
  };
}

/** @param {Accent} accent */
function defs(accent) {
  const c = palette(accent);
  return `  <defs>
    <radialGradient id="bg" cx="0.5" cy="0.42" r="0.8">
      <stop offset="0" stop-color="#1B1D22"/>
      <stop offset="1" stop-color="#0C0D0F"/>
    </radialGradient>
    <radialGradient id="warmGlow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${c.accent}" stop-opacity="0.16"/>
      <stop offset="0.65" stop-color="${c.accent}" stop-opacity="0.04"/>
      <stop offset="1" stop-color="${c.bright}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="paper" x1="0" y1="0" x2="0.25" y2="1">
      <stop offset="0" stop-color="#FFFFFF"/>
      <stop offset="1" stop-color="${c.paper}"/>
    </linearGradient>
    <filter id="sheetShadow" x="-30%" y="-30%" width="170%" height="170%">
      <feDropShadow dx="0" dy="24" stdDeviation="22" flood-color="#000000" flood-opacity="0.46"/>
    </filter>
    <filter id="pencilShadow" x="-30%" y="-50%" width="170%" height="220%">
      <feDropShadow dx="0" dy="16" stdDeviation="14" flood-color="#000000" flood-opacity="0.38"/>
    </filter>
  </defs>`;
}

/** @param {Accent} accent */
function artwork(accent) {
  const c = palette(accent);
  return `  <!-- accent doodle flourish -->
  <path d="M 236 836 C 278 872, 352 878, 398 846 C 432 820, 406 780, 372 798 C 334 818, 366 878, 456 870 C 556 861, 648 810, 784 792"
        fill="none" stroke="${c.bright}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- little sparkles -->
  <g stroke="${c.accent}" stroke-width="16" stroke-linecap="round">
    <line x1="222" y1="286" x2="192" y2="254"/>
    <line x1="186" y1="344" x2="146" y2="336"/>
    <line x1="242" y1="222" x2="226" y2="184"/>
  </g>

  <!-- tilted note sheet character -->
  <g transform="rotate(-6 512 500)">
    <rect x="300" y="196" width="452" height="560" rx="48" fill="url(#paper)" filter="url(#sheetShadow)"/>
    <!-- bookmark ribbon -->
    <path d="M 616 196 L 682 196 L 682 352 L 649 322 L 616 352 Z" fill="${c.accent}" stroke="${c.accent}" stroke-width="12" stroke-linejoin="round"/>
    <!-- friendly face -->
    <g fill="${INK}">
      <circle cx="456" cy="326" r="18"/>
      <circle cx="540" cy="326" r="18"/>
    </g>
    <g fill="#FFFFFF">
      <circle cx="462" cy="320" r="5.5"/>
      <circle cx="546" cy="320" r="5.5"/>
    </g>
    <path d="M 480 360 Q 498 378 516 360" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>
    <!-- blush ticks -->
    <g stroke="${c.accent}" stroke-width="9" stroke-linecap="round">
      <line x1="392" y1="360" x2="378" y2="374"/>
      <line x1="408" y1="370" x2="394" y2="384"/>
      <line x1="604" y1="360" x2="618" y2="374"/>
      <line x1="588" y1="370" x2="602" y2="384"/>
    </g>
    <!-- serif wordmark (outlined so it renders the same everywhere) -->
    <path d="${WORDMARK_PATH}" fill="${INK}"/>
  </g>

  <!-- pencil (kept clear of the wordmark) -->
  <g transform="translate(690 690) rotate(-36)" filter="url(#pencilShadow)">
    <path d="M -270 0 L -176 -39 L -176 39 Z" fill="${c.wood}" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/>
    <path d="M -270 0 L -244 -13 L -244 13 Z" fill="${INK}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
    <rect x="-176" y="-39" width="318" height="78" fill="${c.accent}"/>
    <rect x="-176" y="10" width="318" height="29" fill="${c.deep}"/>
    <rect x="-176" y="-39" width="318" height="78" fill="none" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/>
    <line x1="-150" y1="-18" x2="112" y2="-18" stroke="${c.line}" stroke-width="10" stroke-linecap="round"/>
    <rect x="142" y="-39" width="50" height="78" fill="${FERRULE}" stroke="${INK}" stroke-width="10"/>
    <line x1="159" y1="-30" x2="159" y2="30" stroke="${INK}" stroke-width="8"/>
    <line x1="176" y1="-30" x2="176" y2="30" stroke="${INK}" stroke-width="8"/>
    <path d="M 192 -39 L 240 -39 A 39 39 0 0 1 240 39 L 192 39 Z" fill="#FFFFFF" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/>
  </g>`;
}

/** Full-bleed 1024 square icon (legacy launcher icon and store artwork). @param {Accent} accent */
function buildIconSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
${defs(accent)}
  <rect width="1024" height="1024" fill="url(#bg)"/>
  <circle cx="505" cy="500" r="430" fill="url(#warmGlow)"/>
${artwork(accent)}
</svg>
`;
}

/** Circular legacy icon for API < 26 round-icon launchers. @param {Accent} accent */
function buildRoundSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
${defs(accent)}
  <defs>
    <clipPath id="roundClip"><circle cx="512" cy="512" r="512"/></clipPath>
  </defs>
  <g clip-path="url(#roundClip)">
    <rect width="1024" height="1024" fill="url(#bg)"/>
    <circle cx="505" cy="500" r="430" fill="url(#warmGlow)"/>
${artwork(accent)}
  </g>
</svg>
`;
}

/** Transparent adaptive-icon foreground (artwork sits inside the 66/108 safe zone). @param {Accent} accent */
function buildForegroundSvg(accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
${defs(accent)}
  <g transform="${ADAPTIVE_TRANSFORM}">
${artwork(accent)}
  </g>
</svg>
`;
}

/**
 * Monochrome cutout for Android 13+ themed icons. White shapes on a
 * transparent background; system launchers tint the alpha mask.
 */
function buildMonochromeSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <mask id="monoMask" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
      <rect width="1024" height="1024" fill="#000000"/>
      <g transform="${ADAPTIVE_TRANSFORM}">
        <path d="M 236 836 C 278 872, 352 878, 398 846 C 432 820, 406 780, 372 798 C 334 818, 366 878, 456 870 C 556 861, 648 810, 784 792" fill="none" stroke="#FFFFFF" stroke-width="20" stroke-linecap="round" stroke-linejoin="round"/>
        <g stroke="#FFFFFF" stroke-width="18" stroke-linecap="round">
          <line x1="222" y1="286" x2="192" y2="254"/>
          <line x1="186" y1="344" x2="146" y2="336"/>
          <line x1="242" y1="222" x2="226" y2="184"/>
        </g>
        <g transform="rotate(-6 512 500)">
          <rect x="300" y="196" width="452" height="560" rx="48" fill="#FFFFFF"/>
          <path d="M 616 196 L 682 196 L 682 352 L 649 322 L 616 352 Z" fill="#000000" stroke="#000000" stroke-width="30" stroke-linejoin="round"/>
          <path d="M 616 196 L 682 196 L 682 352 L 649 322 L 616 352 Z" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="12" stroke-linejoin="round"/>
          <circle cx="456" cy="326" r="20" fill="#000000"/>
          <circle cx="540" cy="326" r="20" fill="#000000"/>
          <path d="M 478 359 Q 498 380 518 359" fill="none" stroke="#000000" stroke-width="15" stroke-linecap="round"/>
          <g stroke="#000000" stroke-width="13" stroke-linecap="round">
            <line x1="392" y1="360" x2="376" y2="376"/>
            <line x1="409" y1="370" x2="393" y2="386"/>
            <line x1="604" y1="360" x2="620" y2="376"/>
            <line x1="587" y1="370" x2="603" y2="386"/>
          </g>
          <path d="${WORDMARK_PATH}" fill="#000000"/>
        </g>
        <g transform="translate(690 690) rotate(-36)">
          <g fill="#000000" stroke="#000000" stroke-width="34" stroke-linejoin="round">
            <path d="M -270 0 L -176 -39 L -176 39 Z"/>
            <rect x="-176" y="-39" width="318" height="78"/>
            <rect x="142" y="-39" width="50" height="78"/>
            <path d="M 192 -39 L 240 -39 A 39 39 0 0 1 240 39 L 192 39 Z"/>
          </g>
          <g fill="#FFFFFF" stroke="#FFFFFF" stroke-width="10" stroke-linejoin="round">
            <path d="M -270 0 L -176 -39 L -176 39 Z"/>
            <rect x="-176" y="-39" width="318" height="78"/>
            <rect x="142" y="-39" width="50" height="78"/>
            <path d="M 192 -39 L 240 -39 A 39 39 0 0 1 240 39 L 192 39 Z"/>
          </g>
        </g>
      </g>
    </mask>
  </defs>
  <rect width="1024" height="1024" fill="#FFFFFF" mask="url(#monoMask)"/>
</svg>
`;
}

/** @param {string} id */
function accentOrThrow(id) {
  const found = accents.find((entry) => entry.id === id);
  if (!found) throw new Error(`Unknown accent id: ${id}`);
  return found;
}

const defaultAccent = accentOrThrow(defaultAccentId);

module.exports = {
  ACCENTS: accents,
  DEFAULT_ACCENT: defaultAccent,
  DENSITY_SIZES,
  FOREGROUND_SIZES,
  aliasName,
  accentOrThrow,
  buildIconSvg,
  buildRoundSvg,
  buildForegroundSvg,
  buildMonochromeSvg,
};
