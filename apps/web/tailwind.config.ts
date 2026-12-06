import type { Config } from 'tailwindcss';
const { colors } = require('./lib/brand-tokens.cjs');

/**
 * Paleta substituída (não estendida): só existem cores derivadas da paleta oficial Puro Marketing.
 * Ver lib/brand-tokens.cjs e docs/DESIGN-SYSTEM.md.
 */
export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    colors,
    extend: {
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans Variable"',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
      },
      boxShadow: {
        card: '0 1px 2px color-mix(in srgb, var(--pm-dark) 4%, transparent), 0 1px 3px color-mix(in srgb, var(--pm-dark) 6%, transparent)',
        soft: '0 10px 30px -12px color-mix(in srgb, var(--pm-primary) 25%, transparent)',
        auth: '0 30px 80px -20px color-mix(in srgb, var(--pm-dark) 45%, transparent)',
      },
      borderRadius: { '2.5xl': '1.25rem', '4xl': '2rem' },
    },
  },
  plugins: [],
} satisfies Config;
