import { PaymentMethod, PaymentStatus } from '@pm2/contracts';
import { ChargeResult, CreateChargeInput, PaymentProvider } from './types';

/**
 * PROVEDOR FAKE — exclusivamente para testes e demonstração local.
 * Nunca movimenta dinheiro. Recusa-se a ser criado em produção.
 * O estado das cobranças fica num store injectável (memória ou BD de desenvolvimento).
 */
export interface FakeChargeStore {
  get(id: string): Promise<{
    status: PaymentStatus;
    amountMinor: number;
    merchantTransactionId: string;
    method: PaymentMethod;
  } | null>;
  set(
    id: string,
    v: { status: PaymentStatus; amountMinor: number; merchantTransactionId: string; method: PaymentMethod },
  ): Promise<void>;
}

export class MemoryFakeChargeStore implements FakeChargeStore {
  private m = new Map<string, any>();
  async get(id: string) {
    return this.m.get(id) ?? null;
  }
  async set(id: string, v: any) {
    this.m.set(id, v);
  }
}

export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'FAKE' as const;
  readonly environment = 'fake' as const;

  constructor(
    private readonly store: FakeChargeStore,
    opts: { appEnv: string; nodeEnv?: string },
  ) {
    if (opts.appEnv === 'production' || opts.appEnv === 'staging' || opts.nodeEnv === 'production') {
      throw new Error('FakePaymentProvider é proibido fora de development/test/demo');
    }
  }

  /** Os mesmos métodos documentados do cliente real (UMM sem documentação → fora). */
  enabledMethods(): PaymentMethod[] {
    return ['GPO', 'REF'];
  }

  async createCharge(input: CreateChargeInput): Promise<ChargeResult> {
    if (input.method === 'REF' && !input.reference)
      throw new Error('FAKE: REF exige referenceNumber e dueDate');
    if (input.method === 'GPO' && !input.phoneNumber) throw new Error('FAKE: GPO exige telefone');
    const id = `FAKE-${input.merchantTransactionId}`;
    await this.store.set(id, {
      status: 'PENDING',
      amountMinor: input.amountMinor,
      merchantTransactionId: input.merchantTransactionId,
      method: input.method,
    });
    return {
      providerChargeId: id,
      merchantTransactionId: input.merchantTransactionId,
      status: 'PENDING',
      providerStatus: 'Pending',
      amountMinor: input.amountMinor,
      currency: 'AOA',
      reference:
        input.method === 'REF' && input.reference
          ? {
              entity: '00000',
              number: input.reference.number,
              expiresAt: new Date(input.reference.dueDate + '+01:00'),
            }
          : undefined,
      raw: { fake: true },
      httpStatus: 201,
    };
  }

  async getCharge(ref: { providerChargeId: string; merchantTransactionId: string }): Promise<ChargeResult> {
    const id = ref.providerChargeId;
    const v = await this.store.get(id);
    if (!v)
      return {
        merchantTransactionId: ref.merchantTransactionId,
        status: 'UNKNOWN',
        raw: { fake: true },
        httpStatus: 404,
      };
    return {
      providerChargeId: id,
      merchantTransactionId: v.merchantTransactionId,
      status: v.status,
      providerStatus: v.status,
      amountMinor: v.amountMinor,
      currency: 'AOA',
      raw: { fake: true },
      httpStatus: 200,
    };
  }

  /** Simula a acção do pagador (apenas testes/demo). */
  async simulate(providerChargeId: string, status: PaymentStatus, amountMinor?: number): Promise<void> {
    const v = await this.store.get(providerChargeId);
    if (!v) throw new Error('Cobrança fake inexistente');
    await this.store.set(providerChargeId, { ...v, status, amountMinor: amountMinor ?? v.amountMinor });
  }
}
