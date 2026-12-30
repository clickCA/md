// Renders the md app icon assets from plugins/iconArtwork.js.
//
//   node scripts/generate-icons.js                 # refresh committed icons (default blue accent)
//   node scripts/generate-icons.js --preview DIR   # also write every accent variant to DIR for review
//
// The Android prebuild plugin (plugins/withAndroidIconVariants.js) uses the
// same artwork module to render all accent variants into mipmap resources, so
// the in-app theme colours and the launcher icon always share one palette.
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const {
  ACCENTS,
  DEFAULT_ACCENT,
  buildIconSvg,
  buildRoundSvg,
  buildForegroundSvg,
  buildMonochromeSvg,
} = require('../plugins/iconArtwork');

const mobileRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(mobileRoot, '..', '..');

function render(svg, size, outFile) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, png);
  return outFile;
}

function main() {
  const args = process.argv.slice(2);
  const previewIndex = args.indexOf('--preview');
  const previewDir = previewIndex >= 0 ? path.resolve(args[previewIndex + 1] || '') : null;

  render(buildIconSvg(DEFAULT_ACCENT), 1024, path.join(mobileRoot, 'assets', 'icon.png'));
  render(buildForegroundSvg(DEFAULT_ACCENT), 1024, path.join(mobileRoot, 'assets', 'adaptive-icon.png'));
  render(buildMonochromeSvg(), 1024, path.join(mobileRoot, 'assets', 'monochrome-icon.png'));
  render(buildIconSvg(DEFAULT_ACCENT), 512, path.join(repoRoot, 'docs', 'screenshots', 'icon.png'));
  render(buildIconSvg(DEFAULT_ACCENT), 512, path.join(repoRoot, 'apps', 'desktop', 'src-tauri', 'icons', 'icon.png'));
  console.log('Updated mobile assets, docs/screenshots/icon.png and the desktop icon.');

  if (previewDir) {
    for (const accent of ACCENTS) {
      render(buildIconSvg(accent), 512, path.join(previewDir, `${accent.id}-icon.png`));
      render(buildRoundSvg(accent), 512, path.join(previewDir, `${accent.id}-round.png`));
      render(buildForegroundSvg(accent), 512, path.join(previewDir, `${accent.id}-foreground.png`));
    }
    render(buildMonochromeSvg(), 512, path.join(previewDir, 'monochrome.png'));
    console.log(`Wrote previews for ${ACCENTS.length} accents to ${previewDir}`);
  }
}

main();
