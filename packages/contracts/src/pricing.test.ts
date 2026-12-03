import { describe, expect, it } from 'vitest';
import {
  computeQuote,
  endDateForDuration,
  formatKz,
  inclusiveDays,
  kzToMinor,
  luandaStartOfDayUtc,
  luandaEndExclusiveUtc,
  QuoteValidationError,
  todayInLuanda,
  FeeRuleInput,
  applyBps,
  convertFromAoa,
} from './index';

const rule: FeeRuleInput = {
  version: 1,
  feeBps: 1500,
  fixedFeeMinor: 0,
  taxBps: 0,
  taxBase: 'FEE',
  minDailyMinor: 1000_00,
  maxDailyMinor: 5_000_000_00,
  maxDays: 90,
};

describe('calendário inclusivo (Africa/Luanda)', () => {
  it('10–16 = 7 dias', () => expect(inclusiveDays('2027-01-10', '2027-01-16')).toBe(7));
  it('10–18 = 9 dias', () => expect(inclusiveDays('2027-01-10', '2027-01-18')).toBe(9));
  it('mesmo dia = 1 dia', () => expect(inclusiveDays('2027-01-10', '2027-01-10')).toBe(1));
  it('atravessa mês e ano bissexto', () => expect(inclusiveDays('2028-02-27', '2028-03-01')).toBe(4));
  it('rejeita fim antes do início', () => expect(() => inclusiveDays('2027-01-10', '2027-01-09')).toThrow());
  it('rejeita datas inválidas', () => expect(() => inclusiveDays('2027-02-30', '2027-03-01')).toThrow());
  it('hoje em Luanda vira o dia às 23:00 UTC', () => {
    expect(todayInLuanda(new Date('2027-01-09T22:59:00Z'))).toBe('2027-01-09');
    expect(todayInLuanda(new Date('2027-01-09T23:00:00Z'))).toBe('2027-01-10');
  });
  it('início/fim persistidos em UTC', () => {
    expect(luandaStartOfDayUtc('2027-01-10').toISOString()).toBe('2027-01-09T23:00:00.000Z');
    expect(luandaEndExclusiveUtc('2027-01-16').toISOString()).toBe('2027-01-16T23:00:00.000Z');
  });
  it('durações rápidas', () => {
    expect(endDateForDuration('2027-01-10', 7)).toBe('2027-01-16');
    expect(endDateForDuration('2027-01-30', 3)).toBe('2027-02-01');
  });
});

describe('orçamento', () => {
  const today = '2027-01-01';
  it('1.355 Kz × 7 = 9.485 Kz antes das taxas', () => {
    const q = computeQuote(
      { dailyMinor: kzToMinor(1355), startDate: '2027-01-10', endDate: '2027-01-16', today },
      rule,
    );
    expect(q.days).toBe(7);
    expect(q.mediaMinor).toBe(kzToMinor(9485));
    expect(formatKz(q.mediaMinor)).toBe('9.485 Kz');
  });
  it('10–18 = 9 dias e 12.195 Kz', () => {
    const q = computeQuote(
      { dailyMinor: kzToMinor(1355), startDate: '2027-01-10', endDate: '2027-01-18', today },
      rule,
    );
    expect(q.days).toBe(9);
    expect(q.mediaMinor).toBe(kzToMinor(12195));
  });
  it('taxa separada e arredondamento half-up', () => {
    const q = computeQuote(
      { dailyMinor: kzToMinor(1355), startDate: '2027-01-10', endDate: '2027-01-16', today },
      rule,
    );
    expect(q.feeMinor).toBe(applyBps(948500, 1500)); // 142275
    expect(q.feeMinor).toBe(142275);
    expect(q.totalMinor).toBe(948500 + 142275);
  });
  it('imposto sobre a taxa ou total', () => {
    const r = { ...rule, taxBps: 1400 };
    const q1 = computeQuote({ dailyMinor: 100000, startDate: '2027-01-10', endDate: '2027-01-10', today }, r);
    expect(q1.taxMinor).toBe(applyBps(15000, 1400));
    const q2 = computeQuote(
      { dailyMinor: 100000, startDate: '2027-01-10', endDate: '2027-01-10', today },
      { ...r, taxBase: 'TOTAL' },
    );
    expect(q2.taxMinor).toBe(applyBps(115000, 1400));
  });
  it('limites e datas', () => {
    expect(() =>
      computeQuote({ dailyMinor: 100, startDate: '2027-01-10', endDate: '2027-01-12', today }, rule),
    ).toThrow(QuoteValidationError);
    expect(() =>
      computeQuote({ dailyMinor: 200000, startDate: '2026-12-31', endDate: '2027-01-12', today }, rule),
    ).toThrow(/passado/);
    expect(() =>
      computeQuote({ dailyMinor: 200000, startDate: '2027-01-10', endDate: '2027-06-12', today }, rule),
    ).toThrow(/máxima/);
    expect(() =>
      computeQuote(
        { dailyMinor: 1.5 as number, startDate: '2027-01-10', endDate: '2027-01-12', today },
        rule,
      ),
    ).toThrow();
  });
});

describe('dinheiro', () => {
  it('kzToMinor', () => {
    expect(kzToMinor('1355')).toBe(135500);
    expect(kzToMinor('1355.5')).toBe(135550);
    expect(() => kzToMinor('1,5')).toThrow();
  });
  it('formatKz', () => {
    expect(formatKz(1219500)).toBe('12.195 Kz');
    expect(formatKz(123456789)).toBe('1.234.567,89 Kz');
    expect(formatKz(-5000)).toBe('-50 Kz');
  });
  it('conversão arredonda para baixo', () => {
    // 1 USD = 912.345678 AOA
    expect(convertFromAoa(9123457, 912_345_678)).toBe(10000);
    expect(convertFromAoa(9123456, 912_345_678)).toBe(9999);
  });
});

import {
  aoaMinorToPlatformUnits,
  platformUnitsToAoaMinor,
  platformDecimalToUnits,
  isMetaSupportedCurrency,
  metaCurrencyOffset,
} from './index';
describe('moedas Meta (offsets oficiais)', () => {
  it('AOA não é suportado; USD offset 100; JPY offset 1', () => {
    expect(isMetaSupportedCurrency('AOA')).toBe(false);
    expect(isMetaSupportedCurrency('usd')).toBe(true);
    expect(metaCurrencyOffset('USD')).toBe(100);
    expect(metaCurrencyOffset('JPY')).toBe(1);
  });
  it('9.485 Kz a 950 Kz/USD → 998 cêntimos (arredonda para baixo)', () => {
    expect(aoaMinorToPlatformUnits(948500, 950_000_000, 'USD')).toBe(998);
    expect(aoaMinorToPlatformUnits(948500, 6_100_000, 'JPY')).toBe(1554); // 9485/6.1 = 1554.9 → 1554 ienes
  });
  it('gasto 9,98 USD → Kz arredondado para cima; JPY sem casas decimais', () => {
    expect(platformDecimalToUnits('9.98', 'USD')).toBe(998);
    expect(platformUnitsToAoaMinor(998, 950_000_000, 'USD')).toBe(948100);
    expect(platformDecimalToUnits('1554', 'JPY')).toBe(1554);
    expect(platformUnitsToAoaMinor(1554, 6_100_000, 'JPY')).toBe(947940);
  });
  it('montantes grandes sem perda de precisão', () => {
    expect(aoaMinorToPlatformUnits(5_000_000_000_00, 912_345_678, 'USD')).toBe(548_037_889);
  });
});
