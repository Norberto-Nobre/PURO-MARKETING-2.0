import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

export function formatKz(minor: number | null | undefined, decimals = false): string {
  if (minor === null || minor === undefined || Number.isNaN(minor)) return '—';
  const neg = minor < 0;
  const abs = Math.abs(Math.round(minor));
  const int = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const dec = abs % 100;
  const showDec = decimals || dec !== 0;
  return `${neg ? '-' : ''}${int}${showDec ? ',' + String(dec).padStart(2, '0') : ''} Kz`;
}

export function formatNumber(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

const TZ = 'Africa/Luanda';
export function formatDateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  return new Intl.DateTimeFormat('pt-AO', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(v),
  );
}
export function formatDate(v: string | Date | null | undefined): string {
  if (!v) return '—';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-');
    return `${d}/${m}/${y}`;
  }
  return new Intl.DateTimeFormat('pt-AO', { timeZone: TZ, dateStyle: 'short' }).format(new Date(v));
}

export function newIdempotencyKey(prefix = 'k'): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now();
  return `${prefix}-${rnd}`;
}

/** Valor em unidades menores na moeda indicada (AOA → Kz; outras com o código ISO). */
export function formatMoney(minor: number | null | undefined, currency: string): string {
  if (minor === null || minor === undefined || Number.isNaN(minor)) return '—';
  if (currency === 'AOA') return formatKz(minor, true);
  const v = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    minor / 100,
  );
  return `${currency} ${v}`;
}

/** Data ISO (AAAA-MM-DD) em Luanda, deslocada `offsetDays` dias. */
export function luandaIsoDate(offsetDays = 0, from: Date = new Date()): string {
  const d = new Date(from.getTime() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Luanda' }).format(d);
}
