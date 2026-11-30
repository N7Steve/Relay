#!/usr/bin/env node
// Copies the shared Relay assets (logo, favicons, Geist fonts and the Relay
// palette) from the Rails app into web/, where the Angular build can read
// them. The copies are ignored by Git; npm runs this before build, start and test.

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAILS = resolve(WEB, '..');

const files = [
  ['public/relay-logo.png', 'public/relay-logo.png'],
  ['public/favicon.ico', 'public/favicon.ico'],
  ['public/favicon-32x32.png', 'public/favicon-32x32.png'],
  ['public/apple-touch-icon.png', 'public/apple-touch-icon.png'],
  ['app/assets/fonts/geist/Geist[wght].woff2', 'public/fonts/Geist[wght].woff2'],
  ['app/assets/fonts/geist_mono/GeistMono[wght].woff2', 'public/fonts/GeistMono[wght].woff2'],
  ['app/assets/tailwind/relay-design-system/theme-relay.css', 'src/styles/theme-relay.css'],
];

for (const [from, to] of files) {
  const target = resolve(WEB, to);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(resolve(RAILS, from), target);
}
console.log(`Synced ${files.length} shared Relay assets into web/`);
