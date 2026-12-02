/**
 * Datas de campanha são datas de calendário (YYYY-MM-DD) na zona comercial Africa/Luanda (UTC+01:00, sem horário de verão).
 * Persistência em UTC: início = 00:00 Luanda do primeiro dia; fim = 00:00 Luanda do dia seguinte ao último (exclusivo).
 */
export const LUANDA_OFFSET_MINUTES = 60;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateString(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toUtcDay(s: string): number {
  if (!isValidDateString(s)) throw new Error(`Data inválida: ${s}`);
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** Número de dias inclusivos: 10→16 = 7. */
export function inclusiveDays(start: string, end: string): number {
  const diff = toUtcDay(end) - toUtcDay(start);
  if (diff < 0) throw new Error('A data de fim não pode ser anterior à data de início');
  return diff + 1;
}

/** Data de hoje em Luanda (YYYY-MM-DD). */
export function todayInLuanda(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + LUANDA_OFFSET_MINUTES * 60_000);
  return shifted.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const t = (toUtcDay(date) + days) * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Instante UTC correspondente às 00:00 de Luanda nesse dia. */
export function luandaStartOfDayUtc(date: string): Date {
  return new Date(toUtcDay(date) * 86_400_000 - LUANDA_OFFSET_MINUTES * 60_000);
}

/** Fim exclusivo (00:00 Luanda do dia seguinte), em UTC. */
export function luandaEndExclusiveUtc(date: string): Date {
  return luandaStartOfDayUtc(addDays(date, 1));
}
