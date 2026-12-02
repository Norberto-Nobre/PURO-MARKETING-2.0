/**
 * Dinheiro é sempre representado em unidades mínimas inteiras (cêntimos de Kz).
 * 1 Kz = 100 cêntimos. Nunca floats para montantes.
 */
export type Minor = number;

export function kzToMinor(kz: number | string): Minor {
  const s = typeof kz === 'number' ? kz.toFixed(2) : kz.trim().replace(/\s/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Montante inválido: ${kz}`);
  const [int, dec = ''] = s.split('.');
  const v = Number(int) * 100 + Number(dec.padEnd(2, '0'));
  if (!Number.isSafeInteger(v)) throw new Error('Montante fora do intervalo seguro');
  return v;
}

/** Formata cêntimos como "9.485 Kz" ou "9.485,50 Kz" (convenção angolana). */
export function formatKz(minor: Minor, opts: { decimals?: boolean } = {}): string {
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const int = Math.floor(abs / 100);
  const dec = abs % 100;
  const intStr = int.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const showDec = opts.decimals ?? dec !== 0;
  return `${neg ? '-' : ''}${intStr}${showDec ? ',' + dec.toString().padStart(2, '0') : ''} Kz`;
}

/** Aplica basis points (1/100 de 1%) com arredondamento half-up para o cêntimo. */
export function applyBps(amount: Minor, bps: number): Minor {
  if (!Number.isInteger(bps) || bps < 0) throw new Error('bps inválido');
  return Math.floor((amount * bps + 5000) / 10000);
}

/**
 * Converte AOA (cêntimos) para a moeda da plataforma usando uma taxa "AOA por 1 unidade da moeda".
 * rateScaled = taxa * 1e6 (inteiro). Resultado em unidades mínimas da moeda destino (2 casas), arredondado para baixo
 * para nunca enviar à plataforma mais do que o pago.
 */
export function convertFromAoa(aoaMinor: Minor, rateScaled: number): Minor {
  if (rateScaled <= 0) throw new Error('Taxa de câmbio inválida');
  return Math.floor((aoaMinor * 1_000_000) / rateScaled);
}

/**
 * Moedas suportadas pelas contas publicitárias Meta e respectivo "offset" (documentação oficial:
 * https://developers.facebook.com/docs/marketing-api/currencies, verificada em 2026-12-02).
 * O Kwanza (AOA) NÃO é suportado: as contas da Puro Marketing terão outra moeda e a conversão é obrigatória.
 */
export const META_OFFSET_ONE = [
  'CLP',
  'COP',
  'CRC',
  'HUF',
  'ISK',
  'IDR',
  'JPY',
  'KRW',
  'PYG',
  'TWD',
  'VND',
] as const;
export const META_SUPPORTED_CURRENCIES = [
  'DZD',
  'ARS',
  'AUD',
  'BHD',
  'BDT',
  'BOB',
  'BGN',
  'BRL',
  'GBP',
  'CAD',
  'CLP',
  'CNY',
  'COP',
  'CRC',
  'HRK',
  'CZK',
  'DKK',
  'EGP',
  'EUR',
  'GTQ',
  'HNL',
  'HKD',
  'HUF',
  'ISK',
  'INR',
  'IDR',
  'ILS',
  'JPY',
  'JOD',
  'KES',
  'KRW',
  'LVL',
  'LTL',
  'MOP',
  'MYR',
  'MXN',
  'NZD',
  'NIO',
  'NGN',
  'NOK',
  'PKR',
  'PYG',
  'PEN',
  'PHP',
  'PLN',
  'QAR',
  'RON',
  'RUB',
  'SAR',
  'RSD',
  'SGD',
  'SKK',
  'ZAR',
  'SEK',
  'CHF',
  'TWD',
  'THB',
  'TRY',
  'AED',
  'UAH',
  'USD',
  'UYU',
  'VEF',
  'VND',
  'VES',
] as const;

export function metaCurrencyOffset(currency: string): 1 | 100 {
  return (META_OFFSET_ONE as readonly string[]).includes(currency.toUpperCase()) ? 1 : 100;
}

export function isMetaSupportedCurrency(currency: string): boolean {
  return (META_SUPPORTED_CURRENCIES as readonly string[]).includes(currency.toUpperCase());
}

/**
 * Cêntimos de Kz → unidades da API da plataforma (respeitando o offset), arredondando para BAIXO
 * (nunca se envia mais orçamento do que o pago). rateScaled = Kz por 1 unidade da moeda × 1e6.
 */
export function aoaMinorToPlatformUnits(aoaMinor: Minor, rateScaled: number, currency: string): number {
  if (rateScaled <= 0) throw new Error('Taxa de câmbio inválida');
  const offset = BigInt(metaCurrencyOffset(currency));
  const v = (BigInt(aoaMinor) * 1_000_000n * offset) / (100n * BigInt(rateScaled));
  return Number(v);
}

/** Unidades da plataforma (com offset) → cêntimos de Kz, arredondando para CIMA (gasto nunca subestimado). */
export function platformUnitsToAoaMinor(units: number, rateScaled: number, currency: string): Minor {
  const offset = BigInt(metaCurrencyOffset(currency));
  const num = BigInt(Math.round(units)) * BigInt(rateScaled) * 100n;
  const den = offset * 1_000_000n;
  return Number((num + den - 1n) / den);
}

/** Valor decimal reportado pela plataforma (ex.: spend "12.34") → unidades com offset. */
export function platformDecimalToUnits(value: string | number, currency: string): number {
  return Math.round(Number(value) * metaCurrencyOffset(currency));
}
