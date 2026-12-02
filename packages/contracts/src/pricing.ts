import { addDays, inclusiveDays, isValidDateString, todayInLuanda } from './dates';
import { applyBps, Minor } from './money';

export interface FeeRuleInput {
  id?: string;
  version: number;
  /** Taxa PM2.0 em basis points sobre o investimento de mídia. */
  feeBps: number;
  /** Taxa fixa por campanha (cêntimos). */
  fixedFeeMinor: Minor;
  /** Imposto em basis points (ex.: IVA conforme enquadramento validado). 0 se não configurado. */
  taxBps: number;
  /** Base de incidência do imposto. */
  taxBase: 'FEE' | 'TOTAL';
  minDailyMinor: Minor;
  maxDailyMinor: Minor;
  maxDays: number;
}

export interface QuoteInput {
  dailyMinor: Minor;
  startDate: string;
  endDate: string;
  today?: string;
}

export interface Quote {
  days: number;
  dailyMinor: Minor;
  mediaMinor: Minor;
  feeMinor: Minor;
  taxMinor: Minor;
  totalMinor: Minor;
  feeRuleVersion: number;
  feeRuleId?: string;
}

export class QuoteValidationError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'QuoteValidationError';
  }
}

export function computeQuote(input: QuoteInput, rule: FeeRuleInput): Quote {
  const { dailyMinor, startDate, endDate } = input;
  const today = input.today ?? todayInLuanda();
  if (!Number.isSafeInteger(dailyMinor) || dailyMinor <= 0)
    throw new QuoteValidationError('dailyMinor', 'O valor diário deve ser positivo');
  if (dailyMinor < rule.minDailyMinor)
    throw new QuoteValidationError('dailyMinor', 'O valor diário está abaixo do mínimo permitido');
  if (dailyMinor > rule.maxDailyMinor)
    throw new QuoteValidationError('dailyMinor', 'O valor diário está acima do máximo permitido');
  if (!isValidDateString(startDate)) throw new QuoteValidationError('startDate', 'Data de início inválida');
  if (!isValidDateString(endDate)) throw new QuoteValidationError('endDate', 'Data de fim inválida');
  if (startDate < today)
    throw new QuoteValidationError('startDate', 'A data de início não pode estar no passado');
  if (endDate < startDate)
    throw new QuoteValidationError('endDate', 'A data de fim deve ser igual ou posterior ao início');
  const days = inclusiveDays(startDate, endDate);
  if (days > rule.maxDays) throw new QuoteValidationError('endDate', `Duração máxima: ${rule.maxDays} dias`);

  const mediaMinor = dailyMinor * days;
  const feeMinor = applyBps(mediaMinor, rule.feeBps) + rule.fixedFeeMinor;
  const taxBase = rule.taxBase === 'FEE' ? feeMinor : mediaMinor + feeMinor;
  const taxMinor = applyBps(taxBase, rule.taxBps);
  const totalMinor = mediaMinor + feeMinor + taxMinor;
  if (!Number.isSafeInteger(totalMinor))
    throw new QuoteValidationError('dailyMinor', 'Montante demasiado elevado');
  return {
    days,
    dailyMinor,
    mediaMinor,
    feeMinor,
    taxMinor,
    totalMinor,
    feeRuleVersion: rule.version,
    feeRuleId: rule.id,
  };
}

export const QUICK_DURATIONS = [3, 7, 15, 30] as const;

/** Data de fim para uma duração rápida (dias inclusivos). */
export function endDateForDuration(start: string, days: number): string {
  return addDays(start, days - 1);
}
