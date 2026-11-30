#!/usr/bin/env node
// Relay web design tokens: plain CSS custom properties generated from the same
// source as the classic Tailwind build (design/tokens/relay.tokens.json).
// `node tools/tokens.mjs --check` fails when src/styles/tokens.css is stale.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = resolve(WEB, '../design/tokens/relay.tokens.json');
const OUT = resolve(WEB, 'src/styles/tokens.css');

const name = (path) => '--' + (path.at(-1) === 'DEFAULT' ? path.slice(0, -1) : path).join('-');
const refName = (ref) => name(ref.split('.'));

/** `{a.b}` → var(--a-b); `{a.b|6%}` → the colour at 6% opacity. */
function resolveValue(value) {
  return String(value).replace(/\{([^}|]+)(?:\|(\d+(?:\.\d+)?)%)?\}/g, (_, ref, alpha) =>
    alpha
      ? `color-mix(in srgb, var(${refName(ref)}) ${alpha}%, transparent)`
      : `var(${refName(ref)})`,
  );
}

function* leaves(node, path = []) {
  if (!node || typeof node !== 'object') return;
  if ('$value' in node || node.$type === 'utility') {
    yield [path, node];
    return;
  }
  for (const [key, child] of Object.entries(node)) {
    if (!key.startsWith('$')) yield* leaves(child, [...path, key]);
  }
}

const tokens = JSON.parse(readFileSync(SOURCE, 'utf8'));
const light = [];
const dark = [];
for (const [path, token] of leaves(tokens)) {
  if (path[0] === 'animate') continue;
  const value = token.$value;
  if (typeof value !== 'string' && typeof value !== 'number') continue;
  // Utilities become semantic variables (--text-primary, --bg-inverse...); raw
  // Tailwind class lists have no CSS equivalent.
  if (path[0] === 'utility' && !String(value).includes('{')) continue;
  const variable = path[0] === 'utility' ? name(path.slice(1)) : name(path);
  light.push(`  ${variable}: ${resolveValue(value)};`);
  const darkValue = token.$extensions?.['relay.dark'];
  if (darkValue !== undefined) dark.push(`  ${variable}: ${resolveValue(darkValue)};`);
}

const indent = (lines) => lines.map((line) => '  ' + line).join('\n');
const css = `/*
 * GENERATED — do not edit by hand.
 * Source: design/tokens/relay.tokens.json
 * Build:  npm run tokens (in web/)
 * In the base layer, like the classic build, so the shared Relay palette
 * (theme-relay.css) can override the dark scale.
 */
@layer base {
  :root {
    color-scheme: light;
${indent(light)}
  }

  :root[data-theme='dark'] {
    color-scheme: dark;
${indent(dark)}
  }
}
`;

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    /* missing file is stale */
  }
  if (current !== css) {
    console.error('web/src/styles/tokens.css is stale; run `npm run tokens` in web/.');
    process.exit(1);
  }
} else {
  writeFileSync(OUT, css);
  console.log(`Wrote ${OUT}`);
}
