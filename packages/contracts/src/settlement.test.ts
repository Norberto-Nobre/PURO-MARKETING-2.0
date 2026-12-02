import { describe, expect, it } from 'vitest';
import { applyBps } from './money';
import {
  classifySettlement,
  computeSettlement,
  DEFAULT_REFUND_POLICY,
  policyKeyFor,
  RefundPolicy,
  refundPolicySchema,
  SettlementCases,
} from './settlement';

// Orçamento contratado: 9 485 Kz de mídia, taxa 15 % = 1 422,75 Kz, IVA 14 % sobre a taxa.
const MEDIA = 948_500;
const FEE = applyBps(MEDIA, 1500);
const TAX_RULE = { taxBps: 1400, taxBase: 'FEE' as const };
const TAX = applyBps(FEE, 1400);
const TOTAL = MEDIA + FEE + TAX;
const base = {
  mediaMinor: MEDIA,
  feeMinor: FEE,
  taxMinor: TAX,
  taxRule: TAX_RULE,
  policy: DEFAULT_REFUND_POLICY,
};

describe('classificação dos cenários (gasto já reconciliado)', () => {
  it('rejeição antes/depois da veiculação', () => {
    expect(classifySettlement({ terminal: 'REJECTED', reconciledSpendMinor: 0 })).toBe(
      'REJECTED_BEFORE_DELIVERY',
    );
    expect(classifySettlement({ terminal: 'REJECTED', reconciledSpendMinor: 1 })).toBe(
      'REJECTED_AFTER_DELIVERY',
    );
  });
  it('cancelamento antes da publicação, por falha técnica e depois de iniciar', () => {
    expect(classifySettlement({ terminal: 'CANCELLED', reconciledSpendMinor: 0 })).toBe(
      'CANCELLED_BEFORE_DELIVERY',
    );
    expect(
      classifySettlement({ terminal: 'CANCELLED', reconciledSpendMinor: 0, technicalFailure: true }),
    ).toBe('TECHNICAL_FAILURE_BEFORE_DELIVERY');
    // Falha técnica só conta antes da veiculação: com gasto aplica-se o cancelamento depois de iniciar.
    expect(
      classifySettlement({ terminal: 'CANCELLED', reconciledSpendMinor: 5, technicalFailure: true }),
    ).toBe('CANCELLED_AFTER_START');
  });
  it('conclusão com e sem veiculação', () => {
    expect(classifySettlement({ terminal: 'COMPLETED', reconciledSpendMinor: 100 })).toBe('COMPLETED');
    expect(classifySettlement({ terminal: 'COMPLETED', reconciledSpendMinor: 0 })).toBe(
      'COMPLETED_WITHOUT_DELIVERY',
    );
  });
  it('todos os cenários têm chave de política', () => {
    for (const c of SettlementCases) expect(DEFAULT_REFUND_POLICY[policyKeyFor(c)]).toBeDefined();
  });
});

describe('política proposta (pré-definida)', () => {
  it('rejeitada antes de iniciar: devolução integral do investimento e da taxa', () => {
    const r = computeSettlement({ ...base, case: 'REJECTED_BEFORE_DELIVERY', reconciledSpendMinor: 0 });
    expect(r).toMatchObject({
      mediaChargeMinor: 0,
      feeChargeMinor: 0,
      taxChargeMinor: 0,
      refundMinor: TOTAL,
    });
  });
  it('cancelada antes da publicação: devolução integral', () => {
    const r = computeSettlement({ ...base, case: 'CANCELLED_BEFORE_DELIVERY', reconciledSpendMinor: 0 });
    expect(r.refundMinor).toBe(TOTAL);
  });
  it('falha técnica da PM2.0 antes da veiculação: devolução integral', () => {
    const r = computeSettlement({
      ...base,
      case: 'TECHNICAL_FAILURE_BEFORE_DELIVERY',
      reconciledSpendMinor: 0,
    });
    expect(r.refundMinor).toBe(TOTAL);
  });
  it('cancelada depois de iniciar: mídia não consumida devolvida e taxa proporcional à entrega', () => {
    const spend = 379_400; // 40 % do orçamento de mídia
    const r = computeSettlement({ ...base, case: 'CANCELLED_AFTER_START', reconciledSpendMinor: spend });
    expect(r.treatment).toBe('PROPORTIONAL_FEE');
    expect(r.deliveryBps).toBe(4000);
    expect(r.mediaChargeMinor).toBe(spend);
    expect(r.feeChargeMinor).toBe(Math.floor((FEE * spend) / MEDIA));
    expect(r.taxChargeMinor).toBe(applyBps(r.feeChargeMinor, 1400));
    expect(r.refundMinor).toBe(TOTAL - spend - r.feeChargeMinor - r.taxChargeMinor);
  });
  it('concluída normalmente: mídia reconciliada, sobra devolvida, taxa contratada mantida', () => {
    const spend = 900_000;
    const r = computeSettlement({ ...base, case: 'COMPLETED', reconciledSpendMinor: spend });
    expect(r).toMatchObject({ mediaChargeMinor: spend, feeChargeMinor: FEE, taxChargeMinor: TAX });
    expect(r.refundMinor).toBe(MEDIA - spend);
  });
  it('período terminado sem veiculação: devolução integral', () => {
    const r = computeSettlement({ ...base, case: 'COMPLETED_WITHOUT_DELIVERY', reconciledSpendMinor: 0 });
    expect(r.refundMinor).toBe(TOTAL);
  });
  it('rejeitada depois de iniciar segue a regra do cancelamento depois de iniciar', () => {
    const r = computeSettlement({
      ...base,
      case: 'REJECTED_AFTER_DELIVERY',
      reconciledSpendMinor: MEDIA / 2,
    });
    expect(r.treatment).toBe('PROPORTIONAL_FEE');
    expect(r.feeChargeMinor).toBe(Math.floor(FEE / 2));
  });
});

describe('invariantes de segurança financeira', () => {
  it('gasto acima do orçamento nunca é cobrado ao cliente (excesso registado)', () => {
    const r = computeSettlement({ ...base, case: 'COMPLETED', reconciledSpendMinor: MEDIA + 12_345 });
    expect(r.mediaChargeMinor).toBe(MEDIA);
    expect(r.overspendMinor).toBe(12_345);
    expect(r.refundMinor).toBe(0);
  });
  it('soma das cobranças + devolução = total contratado e nada negativo (varrimento)', () => {
    const policies: RefundPolicy[] = [
      DEFAULT_REFUND_POLICY,
      { ...DEFAULT_REFUND_POLICY, completed: 'PROPORTIONAL_FEE', cancelledAfterStart: 'CHARGE_FEE' },
      {
        ...DEFAULT_REFUND_POLICY,
        rejectedBeforeDelivery: 'CHARGE_FEE',
        cancelledBeforeDelivery: 'CHARGE_FEE',
      },
    ];
    for (const policy of policies)
      for (const c of SettlementCases)
        for (const spend of [0, 1, 7, 333_333, MEDIA - 1, MEDIA, MEDIA * 2])
          for (const taxRule of [TAX_RULE, { taxBps: 1400, taxBase: 'TOTAL' as const }, null]) {
            const tax = taxRule?.taxBase === 'TOTAL' ? applyBps(MEDIA + FEE, 1400) : TAX;
            const r = computeSettlement({
              ...base,
              taxMinor: tax,
              taxRule,
              policy,
              case: c,
              reconciledSpendMinor: spend,
            });
            for (const v of [r.mediaChargeMinor, r.feeChargeMinor, r.taxChargeMinor, r.refundMinor])
              expect(v).toBeGreaterThanOrEqual(0);
            expect(r.mediaChargeMinor).toBeLessThanOrEqual(MEDIA);
            expect(r.feeChargeMinor).toBeLessThanOrEqual(FEE);
            expect(r.taxChargeMinor).toBeLessThanOrEqual(tax);
            expect(r.mediaChargeMinor + r.feeChargeMinor + r.taxChargeMinor + r.refundMinor).toBe(
              MEDIA + FEE + tax,
            );
            expect(Number.isSafeInteger(r.refundMinor)).toBe(true);
          }
  });
  it('arredondamento proporcional a favor do cliente (floor)', () => {
    const r = computeSettlement({
      ...base,
      feeMinor: 100,
      taxMinor: 14,
      case: 'CANCELLED_AFTER_START',
      reconciledSpendMinor: 1,
    });
    expect(r.feeChargeMinor).toBe(0);
  });
  it('imposto com base TOTAL incide sobre a mídia efectivamente cobrada', () => {
    const tax = applyBps(MEDIA + FEE, 1400);
    const r = computeSettlement({
      ...base,
      taxMinor: tax,
      taxRule: { taxBps: 1400, taxBase: 'TOTAL' },
      case: 'COMPLETED',
      reconciledSpendMinor: 500_000,
    });
    expect(r.taxChargeMinor).toBe(applyBps(500_000 + FEE, 1400));
  });
  it('montantes inválidos são recusados', () => {
    expect(() => computeSettlement({ ...base, case: 'COMPLETED', reconciledSpendMinor: -1 })).toThrow();
    expect(() => computeSettlement({ ...base, case: 'COMPLETED', reconciledSpendMinor: 1.5 })).toThrow();
  });
  it('configuração: valores fora do domínio e prazo inferior a 1 h são recusados', () => {
    expect(refundPolicySchema.safeParse(DEFAULT_REFUND_POLICY).success).toBe(true);
    expect(refundPolicySchema.safeParse({ ...DEFAULT_REFUND_POLICY, completed: 'FREE' }).success).toBe(false);
    expect(refundPolicySchema.safeParse({ ...DEFAULT_REFUND_POLICY, settlementDelayHours: 0 }).success).toBe(
      false,
    );
  });
});

describe('máquina de estados: transições necessárias à liquidação', () => {
  it('cancelamento de campanha em veiculação só pela administração; conclusão em análise/agendada', async () => {
    const { canTransition } = await import('./state-machine');
    expect(canTransition('ACTIVA', 'CANCELADA', 'ADMIN')).toBe(true);
    expect(canTransition('ACTIVA', 'CANCELADA', 'CLIENT')).toBe(false);
    expect(canTransition('EM_ANALISE_EXTERNA', 'CONCLUIDA', 'WORKER')).toBe(true);
    expect(canTransition('AGENDADA', 'CONCLUIDA', 'WORKER')).toBe(true);
    expect(canTransition('PAUSADA', 'REJEITADA_EXTERNA', 'WORKER')).toBe(true);
    expect(canTransition('EM_PUBLICACAO', 'CANCELADA', 'ADMIN')).toBe(false);
  });
});
