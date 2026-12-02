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
