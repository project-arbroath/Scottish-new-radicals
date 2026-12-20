'use strict';
// Neutral, code-native card icon. Regenerate with Node and dev dependency pngjs.
const { PNG } = require('pngjs');
const { writeFileSync } = require('node:fs');
const path = require('node:path');
for (const size of [180, 192, 512]) {
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (size * y + x) * 4;
    const body = x > size * .2 && x < size * .8 && y > size * .29 && y < size * .71;
    const line = body && x > size * .3 && x < size * .62 && ((y > size * .41 && y < size * .45) || (y > size * .55 && y < size * .59));
    const rgb = line ? [23, 62, 56] : body ? [238, 245, 240] : [23, 62, 56];
    png.data.set([...rgb, 255], i);
  }
  writeFileSync(path.join(__dirname, `../pwa/icon-${size}.png`), PNG.sync.write(png));
}
