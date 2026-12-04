#!/usr/bin/env node
/**
 * Verificação automática da identidade visual Puro Marketing.
 * Falha se encontrar, nos estilos/componentes do frontend:
 *  - cores literais (HEX, rgb/rgba, hsl/hsla) fora dos ficheiros de tokens;
 *  - classes Tailwind com cor arbitrária (ex.: bg-[#ff0000]);
 *  - tokens diferentes da paleta oficial ("Paleta de Cores PM.pdf").
 * Uso: node scripts/brand-check.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const WEB = join(ROOT, 'apps/web');
const OFFICIAL = {
  primary: '#212F98',
  secondary: '#1DA8ED',
  accent: '#FFAF00',
  dark: '#1C2A33',
  white: '#FFFFFF',
};
const ALLOWED_HEX = new Set(Object.values(OFFICIAL).map((h) => h.toLowerCase()));
/** Ficheiros onde a paleta é definida (únicos sítios com HEX). */
const TOKEN_FILES = new Set(['apps/web/lib/brand-tokens.cjs', 'apps/web/app/globals.css']);
const SCAN_DIRS = ['app', 'components', 'lib'];
const EXT = /\.(tsx?|jsx?|cjs|mjs|css)$/;

const problems = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (EXT.test(name)) check(p);
  }
}
function check(file) {
  const rel = relative(ROOT, file);
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/brand-check:\s*allow/.test(line) || /brand-check:\s*allow/.test(lines[i - 1] ?? '')) return;
    const at = `${rel}:${i + 1}`;
    for (const m of line.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
      // ignora âncoras/URLs e entidades
      const before = line.slice(Math.max(0, m.index - 1), m.index);
      if (/[\w/&]/.test(before)) continue;
      const hex = m[0].toLowerCase();
      if (!TOKEN_FILES.has(rel)) problems.push(`${at}: cor literal ${m[0]} (use os tokens da paleta)`);
      else if (!ALLOWED_HEX.has(hex)) problems.push(`${at}: ${m[0]} não pertence à paleta oficial`);
    }
    if (!TOKEN_FILES.has(rel) && /\b(rgba?|hsla?)\(\s*\d/.test(line))
      problems.push(`${at}: cor literal rgb/hsl (use os tokens da paleta)`);
    for (const m of line.matchAll(/\b[a-z-]+-\[(#|rgb|hsl)[^\]]*\]/g))
      problems.push(`${at}: classe com cor arbitrária ${m[0]}`);
  });
}
for (const d of SCAN_DIRS) walk(join(WEB, d));

// Os tokens CSS têm de corresponder exactamente à paleta oficial.
const css = readFileSync(join(WEB, 'app/globals.css'), 'utf8');
for (const [k, hex] of Object.entries(OFFICIAL)) {
  const m = css.match(new RegExp(`--pm-${k}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m || m[1].toLowerCase() !== hex.toLowerCase()) problems.push(`globals.css: --pm-${k} deve ser ${hex}`);
}
// O Tailwind tem de substituir (não estender) a paleta por defeito.
const tw = readFileSync(join(WEB, 'tailwind.config.ts'), 'utf8');
if (!/theme:\s*{\s*colors,/.test(tw))
  problems.push('tailwind.config.ts: theme.colors deve ser a paleta derivada');

if (problems.length) {
  console.error(
    `Identidade visual: ${problems.length} problema(s)\n` + problems.map((p) => ' - ' + p).join('\n'),
  );
  process.exit(1);
}
console.log('Identidade visual: apenas cores da paleta oficial Puro Marketing.');
