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
