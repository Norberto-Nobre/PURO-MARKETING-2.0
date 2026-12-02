import { z } from 'zod';
import { applyBps, Minor } from './money';

/**
 * Política de devoluções e liquidação final das campanhas (FIN-3).
 *
 * Regra transversal: o investimento de mídia é sempre consumido apenas até ao gasto externo RECONCILIADO
 * (limitado ao orçamento de mídia) e o remanescente volta ao saldo do cliente. A política define apenas o
 * tratamento da taxa de serviço PM2.0 (e do imposto que sobre ela incide) em cada cenário.
 *
 *  - REFUND_FEE        → taxa devolvida integralmente (taxa cobrada = 0)
 *  - PROPORTIONAL_FEE  → taxa cobrada na proporção da entrega efectuada (gasto reconciliado ÷ orçamento de mídia)
 *  - CHARGE_FEE        → taxa cobrada integralmente (condições contratadas)
 */
export const FeeTreatments = ['REFUND_FEE', 'PROPORTIONAL_FEE', 'CHARGE_FEE'] as const;
export type FeeTreatment = (typeof FeeTreatments)[number];

export const SettlementCases = [
  /** Rejeitada (pela Puro Marketing ou pela plataforma) antes de qualquer veiculação. */
  'REJECTED_BEFORE_DELIVERY',
  /** Cancelada antes da publicação ou, já publicada, antes de qualquer veiculação. */
  'CANCELLED_BEFORE_DELIVERY',
  /** Falha técnica da PM2.0 (publicação falhou) antes da veiculação. */
  'TECHNICAL_FAILURE_BEFORE_DELIVERY',
  /** Cancelada depois de iniciada a veiculação. */
  'CANCELLED_AFTER_START',
  /** Rejeitada pela plataforma depois de já ter havido veiculação (gasto > 0). */
  'REJECTED_AFTER_DELIVERY',
  /** Concluída normalmente (período terminado). */
  'COMPLETED',
  /** Período terminado sem qualquer veiculação (ex.: ficou em análise externa até ao fim). */
  'COMPLETED_WITHOUT_DELIVERY',
] as const;
export type SettlementCase = (typeof SettlementCases)[number];

export const SettlementCaseLabels: Record<SettlementCase, string> = {
  REJECTED_BEFORE_DELIVERY: 'Rejeitada antes de iniciar a veiculação',
  CANCELLED_BEFORE_DELIVERY: 'Cancelada antes da publicação/veiculação',
  TECHNICAL_FAILURE_BEFORE_DELIVERY: 'Falha técnica da PM2.0 antes da veiculação',
  CANCELLED_AFTER_START: 'Cancelada depois de iniciar',
  REJECTED_AFTER_DELIVERY: 'Rejeitada pela plataforma depois de iniciar',
  COMPLETED: 'Concluída normalmente',
  COMPLETED_WITHOUT_DELIVERY: 'Período terminado sem veiculação',
};

const treatment = z.enum(FeeTreatments);

export const refundPolicySchema = z.object({
  rejectedBeforeDelivery: treatment,
  cancelledBeforeDelivery: treatment,
  technicalFailureBeforeDelivery: treatment,
  cancelledAfterStart: treatment,
  completed: treatment,
  completedWithoutDelivery: treatment,
  /**
   * Horas de espera após o fim/cancelamento/rejeição antes da reconciliação final (atraso de reporte das
   * plataformas). Nunca há devolução antes de uma leitura final do gasto externo feita depois deste prazo.
   */
  settlementDelayHours: z.number().int().min(1).max(720),
});
export type RefundPolicy = z.infer<typeof refundPolicySchema>;

/** Política proposta (pré-definida). Configurável pela administração (finance.fees.manage + MFA). */
export const DEFAULT_REFUND_POLICY: RefundPolicy = {
  rejectedBeforeDelivery: 'REFUND_FEE',
  cancelledBeforeDelivery: 'REFUND_FEE',
  technicalFailureBeforeDelivery: 'REFUND_FEE',
  cancelledAfterStart: 'PROPORTIONAL_FEE',
  completed: 'CHARGE_FEE',
  completedWithoutDelivery: 'REFUND_FEE',
  settlementDelayHours: 24,
};

export const refundPolicyUpdateSchema = z.object({
  policy: refundPolicySchema,
  reason: z.string().trim().min(5).max(500),
  confirm: z.literal(true),
});

export function policyKeyFor(c: SettlementCase): Exclude<keyof RefundPolicy, 'settlementDelayHours'> {
  switch (c) {
    case 'REJECTED_BEFORE_DELIVERY':
      return 'rejectedBeforeDelivery';
    case 'CANCELLED_BEFORE_DELIVERY':
      return 'cancelledBeforeDelivery';
    case 'TECHNICAL_FAILURE_BEFORE_DELIVERY':
      return 'technicalFailureBeforeDelivery';
    case 'CANCELLED_AFTER_START':
    case 'REJECTED_AFTER_DELIVERY':
      return 'cancelledAfterStart';
    case 'COMPLETED':
      return 'completed';
    case 'COMPLETED_WITHOUT_DELIVERY':
      return 'completedWithoutDelivery';
  }
}

export type TerminalKind = 'REJECTED' | 'CANCELLED' | 'COMPLETED';

/** Classifica o cenário a partir de factos verificados (o gasto já tem de estar reconciliado). */
export function classifySettlement(f: {
  terminal: TerminalKind;
  reconciledSpendMinor: Minor;
  technicalFailure?: boolean;
}): SettlementCase {
  const delivered = f.reconciledSpendMinor > 0;
  if (f.terminal === 'REJECTED') return delivered ? 'REJECTED_AFTER_DELIVERY' : 'REJECTED_BEFORE_DELIVERY';
  if (f.terminal === 'COMPLETED') return delivered ? 'COMPLETED' : 'COMPLETED_WITHOUT_DELIVERY';
  if (delivered) return 'CANCELLED_AFTER_START';
  return f.technicalFailure ? 'TECHNICAL_FAILURE_BEFORE_DELIVERY' : 'CANCELLED_BEFORE_DELIVERY';
}

export interface SettlementInput {
  case: SettlementCase;
  policy: RefundPolicy;
  /** Valores contratados (reserva aprovada). */
  mediaMinor: Minor;
  feeMinor: Minor;
  taxMinor: Minor;
  /** Gasto externo reconciliado, convertido para Kz com a cotação registada na campanha. */
  reconciledSpendMinor: Minor;
  /** Regra fiscal da versão aprovada (para recalcular o imposto sobre o que é efectivamente cobrado). */
  taxRule?: { taxBps: number; taxBase: 'FEE' | 'TOTAL' } | null;
}

export interface SettlementAmounts {
  case: SettlementCase;
  treatment: FeeTreatment;
  /** Mídia cobrada = min(gasto reconciliado, orçamento de mídia). */
  mediaChargeMinor: Minor;
  feeChargeMinor: Minor;
  taxChargeMinor: Minor;
  /** Total que volta ao cliente (mídia não consumida + taxa/imposto não cobrados). */
  refundMinor: Minor;
  /** Gasto acima do orçamento de mídia (suportado pela PM2.0, nunca cobrado ao cliente). */
  overspendMinor: Minor;
  /** Entrega efectuada em pontos-base (0–10000), base da cobrança proporcional. */
  deliveryBps: number;
}

/**
 * Calcula a liquidação final. Arredondamentos sempre a favor do cliente (floor nas cobranças proporcionais).
 * Nunca cobra mais do que o contratado em nenhuma rubrica.
 */
export function computeSettlement(i: SettlementInput): SettlementAmounts {
  for (const [k, v] of Object.entries({
    mediaMinor: i.mediaMinor,
    feeMinor: i.feeMinor,
    taxMinor: i.taxMinor,
    reconciledSpendMinor: i.reconciledSpendMinor,
  }))
    if (!Number.isSafeInteger(v) || v < 0) throw new Error(`Montante inválido: ${k}`);
  const treatment = i.policy[policyKeyFor(i.case)];
  const mediaChargeMinor = Math.min(i.reconciledSpendMinor, i.mediaMinor);
  const overspendMinor = Math.max(0, i.reconciledSpendMinor - i.mediaMinor);
  const deliveryBps =
    i.mediaMinor > 0 ? Number((BigInt(mediaChargeMinor) * 10000n) / BigInt(i.mediaMinor)) : 0;

  let feeChargeMinor: Minor;
  if (treatment === 'REFUND_FEE') feeChargeMinor = 0;
  else if (treatment === 'CHARGE_FEE') feeChargeMinor = i.feeMinor;
  else
    feeChargeMinor =
      i.mediaMinor > 0 ? Number((BigInt(i.feeMinor) * BigInt(mediaChargeMinor)) / BigInt(i.mediaMinor)) : 0;

  let taxChargeMinor: Minor;
  if (i.taxRule) {
    const base = i.taxRule.taxBase === 'FEE' ? feeChargeMinor : mediaChargeMinor + feeChargeMinor;
    taxChargeMinor = Math.min(i.taxMinor, applyBps(base, i.taxRule.taxBps));
  } else {
    // Sem regra fiscal conhecida: imposto proporcional ao que é efectivamente cobrado.
    const contracted = i.mediaMinor + i.feeMinor;
    taxChargeMinor =
      contracted > 0
        ? Number((BigInt(i.taxMinor) * BigInt(mediaChargeMinor + feeChargeMinor)) / BigInt(contracted))
        : 0;
  }

  const total = i.mediaMinor + i.feeMinor + i.taxMinor;
  const refundMinor = total - mediaChargeMinor - feeChargeMinor - taxChargeMinor;
  return {
    case: i.case,
    treatment,
    mediaChargeMinor,
    feeChargeMinor,
    taxChargeMinor,
    refundMinor,
    overspendMinor,
    deliveryBps,
  };
}
