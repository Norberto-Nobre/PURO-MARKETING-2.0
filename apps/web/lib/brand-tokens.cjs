/**
 * Identidade visual Puro Marketing — ÚNICA fonte das cores da aplicação.
 * Cores oficiais ("Paleta de Cores PM.pdf"). Nenhum outro valor HEX é permitido nos estilos:
 * todas as variações (fundos suaves, bordas, hover, estados) derivam destas cinco cores através de
 * `color-mix` (mistura com o branco, com o azul escuro ou com transparência).
 * Verificado por `npm run brand:check`.
 */
const PM = {
  primary: '#212F98', // Azul principal
  secondary: '#1DA8ED', // Azul secundário
  accent: '#FFAF00', // Amarelo
  dark: '#1C2A33', // Azul escuro
  white: '#FFFFFF', // Branco
};

const v = (name) => `var(--pm-${name})`;
const tint = (c, pct) => `color-mix(in srgb, ${v(c)} ${pct}%, ${v('white')})`;
const shade = (c, pct) => `color-mix(in srgb, ${v(c)} ${pct}%, ${v('dark')})`;

/** Escala derivada: 50–400 = mistura com branco; 500 = quase a cor; 600 = a cor oficial; 700–950 = mistura com o azul escuro. */
function scale(c) {
  return {
    50: tint(c, 6),
    100: tint(c, 12),
    200: tint(c, 22),
    300: tint(c, 40),
    400: tint(c, 65),
    500: tint(c, 88),
    600: v(c),
    700: shade(c, 82),
    800: shade(c, 65),
    900: shade(c, 50),
    950: shade(c, 35),
  };
}

/** Escala neutra a partir do azul escuro (texto, bordas, superfícies). */
const ink = {
  50: tint('dark', 3),
  100: tint('dark', 6),
  200: tint('dark', 11),
  300: tint('dark', 20),
  400: tint('dark', 40),
  500: tint('dark', 58),
  600: tint('dark', 72),
  700: tint('dark', 84),
  800: tint('dark', 93),
  900: v('dark'),
  950: v('dark'),
};

/** Erro/perigo sem vermelho: fundos amarelos suaves (atenção) e texto/acções no azul escuro, sempre com ícone e texto. */
const danger = {
  50: tint('accent', 8),
  100: tint('accent', 14),
  200: tint('accent', 30),
  300: tint('accent', 55),
  400: v('accent'),
  500: v('accent'),
  600: v('dark'),
  700: v('dark'),
  800: v('dark'),
  900: v('dark'),
  950: v('dark'),
};

/** Permite modificadores de opacidade do Tailwind (ex.: bg-primary-600/50) sem novos valores. */
function withAlpha(value) {
  return ({ opacityValue }) =>
    opacityValue === undefined || opacityValue === '1' || opacityValue === 1
      ? value
      : `color-mix(in srgb, ${value} calc(${opacityValue} * 100%), transparent)`;
}
function alphaScale(s) {
  return Object.fromEntries(Object.entries(s).map(([k, val]) => [k, withAlpha(val)]));
}

const primary = alphaScale(scale('primary'));
const secondary = alphaScale(scale('secondary'));
const accent = alphaScale(scale('accent'));
const inkA = alphaScale(ink);
const dangerA = alphaScale(danger);

/**
 * Paleta Tailwind completa (substitui a paleta por defeito). Os nomes antigos (slate, red, emerald…) continuam a
 * existir para não partir componentes, mas apontam para cores derivadas da paleta oficial.
 */
const colors = {
  transparent: 'transparent',
  current: 'currentColor',
  inherit: 'inherit',
  white: withAlpha(v('white')),
  black: withAlpha(v('dark')),
  // Semânticos (preferidos em código novo)
  primary,
  secondary,
  accent,
  ink: inkA,
  danger: dangerA,
  surface: withAlpha(tint('primary', 3)),
  /** Fundo dos campos de formulário (azul muito suave: secundário + principal sobre branco). */
  field: withAlpha(`color-mix(in srgb, ${v('secondary')} 7%, ${tint('primary', 5)})`),
  // Compatibilidade
  brand: primary,
  indigo: primary,
  blue: primary,
  violet: primary,
  purple: primary,
  sky: secondary,
  cyan: secondary,
  teal: secondary,
  emerald: secondary,
  green: secondary,
  lime: secondary,
  amber: accent,
  yellow: accent,
  orange: accent,
  red: dangerA,
  rose: dangerA,
  pink: dangerA,
  fuchsia: dangerA,
  slate: inkA,
  gray: inkA,
  zinc: inkA,
  neutral: inkA,
  stone: inkA,
};

module.exports = { PM, colors, tint, shade };
