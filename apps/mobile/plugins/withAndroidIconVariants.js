// @ts-check
/**
 * Declares one launcher activity-alias per accent from src/theme/accents.json
 * and renders matching icon resources into the generated Android project:
 *
 * - mipmap-<density>/ic_launcher_<id>.png            legacy icon (API < 26)
 * - mipmap-<density>/ic_launcher_<id>_round.png      round legacy icon
 * - mipmap-<density>/ic_launcher_<id>_foreground.png adaptive foreground
 * - mipmap-anydpi-v26/ic_launcher_<id>[_round].xml   adaptive icon XML
 * - mipmap-<density>/ic_launcher_md_monochrome.png   shared Android 13 themed icon
 *
 * MainActivity keeps only its deep-link filter; the MAIN/LAUNCHER intent-filter
 * moves to the aliases (default alias enabled, the rest disabled). The
 * NativeAppIcon module toggles which alias is enabled when the user picks a
 * theme colour in the app, so the home-screen icon recolours to match.
 */
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const { Resvg } = require('@resvg/resvg-js');
const fs = require('fs');
const path = require('path');

const {
  ACCENTS,
  DEFAULT_ACCENT,
  DENSITY_SIZES,
  FOREGROUND_SIZES,
  aliasName,
  buildIconSvg,
  buildRoundSvg,
  buildForegroundSvg,
  buildMonochromeSvg,
} = require('./iconArtwork');

const MONOCHROME_RES = 'ic_launcher_md_monochrome';

/** @param {string} svg @param {number} size @param {string} outFile */
function renderPng(svg, size, outFile) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, png);
}

/** @param {string} id */
function adaptiveIconXml(id) {
  return `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/iconBackground"/>
    <foreground android:drawable="@mipmap/ic_launcher_${id}_foreground"/>
    <monochrome android:drawable="@mipmap/${MONOCHROME_RES}"/>
</adaptive-icon>
`;
}

const withIconResources = (config) =>
  withDangerousMod(config, [
    'android',
    (cfg) => {
      const resRoot = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res');
      const anydpiDir = path.join(resRoot, 'mipmap-anydpi-v26');
      fs.mkdirSync(anydpiDir, { recursive: true });

      for (const accent of ACCENTS) {
        const id = accent.id;
        const iconSvg = buildIconSvg(accent);
        const roundSvg = buildRoundSvg(accent);
        const foregroundSvg = buildForegroundSvg(accent);

        for (const [density, size] of Object.entries(DENSITY_SIZES)) {
          const dir = path.join(resRoot, `mipmap-${density}`);
          renderPng(iconSvg, size, path.join(dir, `ic_launcher_${id}.png`));
          renderPng(roundSvg, size, path.join(dir, `ic_launcher_${id}_round.png`));
        }
        for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
          const dir = path.join(resRoot, `mipmap-${density}`);
          renderPng(foregroundSvg, size, path.join(dir, `ic_launcher_${id}_foreground.png`));
        }
        fs.writeFileSync(path.join(anydpiDir, `ic_launcher_${id}.xml`), adaptiveIconXml(id));
        fs.writeFileSync(path.join(anydpiDir, `ic_launcher_${id}_round.xml`), adaptiveIconXml(id));
      }

      const monochromeSvg = buildMonochromeSvg();
      for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
        renderPng(
          monochromeSvg,
          size,
          path.join(resRoot, `mipmap-${density}`, `${MONOCHROME_RES}.png`)
        );
      }
      return cfg;
    },
  ]);

const withIconAliases = (config) =>
  withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application && cfg.modResults.manifest.application[0];
    if (!application) {
      throw new Error('withAndroidIconVariants: <application> not found in AndroidManifest.xml');
    }

    const activities = application.activity || [];
    const mainActivity = activities.find(
      (activity) => activity.$ && activity.$['android:name'] === '.MainActivity'
    );
    if (!mainActivity) {
      throw new Error('withAndroidIconVariants: .MainActivity not found in AndroidManifest.xml');
    }

    // Launcher entry moves to the aliases; MainActivity keeps the md:// deep link only.
    const filters = mainActivity['intent-filter'] || [];
    const remaining = filters.filter((filter) => {
      const actions = (filter.action || []).map((item) => item.$ && item.$['android:name']);
      const categories = (filter.category || []).map((item) => item.$ && item.$['android:name']);
      return !(
        actions.includes('android.intent.action.MAIN') &&
        categories.includes('android.intent.category.LAUNCHER')
      );
    });
    if (remaining.length > 0) {
      mainActivity['intent-filter'] = remaining;
    } else {
      delete mainActivity['intent-filter'];
    }

    const aliasNames = new Set(ACCENTS.map((accent) => `.${aliasName(accent.id)}`));
    const keptAliases = (application['activity-alias'] || []).filter(
      (alias) => !(alias.$ && aliasNames.has(alias.$['android:name']))
    );
    const aliases = ACCENTS.map((accent) => ({
      $: {
        'android:name': `.${aliasName(accent.id)}`,
        'android:targetActivity': '.MainActivity',
        'android:label': '@string/app_name',
        'android:icon': `@mipmap/ic_launcher_${accent.id}`,
        'android:roundIcon': `@mipmap/ic_launcher_${accent.id}_round`,
        'android:enabled': accent.id === DEFAULT_ACCENT.id ? 'true' : 'false',
        'android:exported': 'true',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
          category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
        },
      ],
    }));
    application['activity-alias'] = [...keptAliases, ...aliases];
    return cfg;
  });

/** @param {import('@expo/config-plugins').ExpoConfig} config */
module.exports = function withAndroidIconVariants(config) {
  return withIconAliases(withIconResources(config));
};
