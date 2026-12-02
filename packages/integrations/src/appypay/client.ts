import { PaymentMethod } from '@pm2/contracts';
import { FetchLike, IntegrationError, fetchWithTimeout, sanitize } from '../http';
import {
  ChargeResult,
  CreateChargeInput,
  PaymentProvider,
  appyPayOutcome,
  sanitizeChargeDescription,
} from './types';

/**
 * Cliente AppyPay API v2.0 (servidor-servidor), alinhado com a documentação oficial publicada em
 * suporte-appypay.freshdesk.com (artigos 501000385501, 501000385502, 501000385503, 501000385505 — ver
 * docs/HOMOLOGACAO-APPYPAY.md). ESTADO: CONFIGURADA MAS NÃO VERIFICADA (sem credenciais sandbox).
 * UMM (Unitel Money) não tem documentação de cobrança publicada → desactivado até documentação/homologação.
 */
export interface AppyPayConfig {
  environment: 'sandbox' | 'production';
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  resource: string;
  baseUrl: string;
  methodKeys: Partial<Record<PaymentMethod, string>>;
  paths?: { charges?: string };
  timeoutMs?: number;
}

export class AppyPayClient implements PaymentProvider {
  readonly name = 'APPYPAY' as const;
  private token?: { value: string; expiresAt: number };
  private inflight?: Promise<string>;

  constructor(
    private readonly cfg: AppyPayConfig,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => number = Date.now,
  ) {
    for (const k of ['clientId', 'clientSecret', 'tokenUrl', 'resource', 'baseUrl'] as const) {
      if (!cfg[k])
        throw new IntegrationError(`AppyPay: configuração incompleta (${k})`, 'PERMANENT', 'APPYPAY');
    }
    if (!/^https:\/\//.test(cfg.baseUrl) || !/^https:\/\//.test(cfg.tokenUrl)) {
      throw new IntegrationError('AppyPay: URLs devem usar HTTPS', 'PERMANENT', 'APPYPAY');
    }
  }

  get environment() {
    return this.cfg.environment;
  }

  /** Apenas métodos documentados (GPO, REF) e com chave configurada. */
  enabledMethods(): PaymentMethod[] {
    return (['GPO', 'REF'] as PaymentMethod[]).filter((m) => !!this.cfg.methodKeys[m]);
  }

  private get chargesPath() {
    return this.cfg.paths?.charges ?? '/v2.0/charges';
  }

  /** Token com cache até 60 s antes da expiração; pedidos concorrentes partilham a mesma renovação. */
  async getAccessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - 60_000 > this.now()) return this.token.value;
    if (this.inflight) return this.inflight;
    this.inflight = (async () => {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.cfg.clientId,
        client_secret: this.cfg.clientSecret,
        resource: this.cfg.resource,
      });
      let res: Response;
      try {
        res = await fetchWithTimeout(
          this.fetchImpl,
          this.cfg.tokenUrl,
          { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
          this.cfg.timeoutMs ?? 15_000,
        );
      } catch {
        throw new IntegrationError('AppyPay: falha de rede ao obter token', 'RETRYABLE', 'APPYPAY');
      }
      if (!res.ok) {
        throw new IntegrationError(
          `AppyPay: token recusado (HTTP ${res.status})`,
          res.status >= 500 ? 'RETRYABLE' : 'AUTH',
          'APPYPAY',
          {
            status: res.status,
          },
        );
      }
      const json = (await res.json()) as { access_token?: string; expires_in?: number | string };
      if (!json.access_token)
        throw new IntegrationError('AppyPay: resposta de token sem access_token', 'AUTH', 'APPYPAY');
      const ttl = Number(json.expires_in ?? 3600);
      this.token = { value: json.access_token, expiresAt: this.now() + ttl * 1000 };
      return json.access_token;
    })();
    try {
      return await this.inflight;
    } finally {
      this.inflight = undefined;
    }
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: any }> {
    const token = await this.getAccessToken();
    let res: Response;
    try {
      res = await fetchWithTimeout(
        this.fetchImpl,
        `${this.cfg.baseUrl.replace(/\/$/, '')}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
        },
        this.cfg.timeoutMs ?? 30_000,
      );
    } catch {
      // Timeout/rede: o pedido pode ter chegado ao fornecedor — NUNCA repetir create sem reconciliar.
      throw new IntegrationError('AppyPay: sem resposta (estado desconhecido)', 'TIMEOUT_UNKNOWN', 'APPYPAY');
    }
    if (res.status === 401) this.token = undefined;
    const text = await res.text();
    let json: any = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = { nonJson: text.slice(0, 500) };
    }
    return { status: res.status, json };
  }

  private parseCharge(status: number, json: any): ChargeResult {
    const rs = json?.responseStatus;
    const outcome = appyPayOutcome(rs);
    const ref = rs?.reference ?? json?.reference;
    const amount = json?.amount;
    return {
      providerChargeId: typeof json?.id === 'string' ? json.id : undefined,
      merchantTransactionId:
        typeof json?.merchantTransactionId === 'string' ? json.merchantTransactionId : undefined,
      providerStatus: outcome.text,
      providerCode: outcome.code,
      status: outcome.status,
      // amount é "number" em Kz (doc. oficial); convertido para cêntimos.
      amountMinor: typeof amount === 'number' ? Math.round(amount * 100) : undefined,
      currency: typeof json?.currency === 'string' ? json.currency : undefined,
      reference:
        ref && (ref.referenceNumber || ref.entity)
          ? {
              entity: ref.entity?.toString(),
              number: ref.referenceNumber?.toString(),
              expiresAt: ref.dueDate ? new Date(ref.dueDate) : undefined,
            }
          : undefined,
      raw: sanitize(json),
      httpStatus: status,
    };
  }

  async createCharge(input: CreateChargeInput): Promise<ChargeResult> {
    if (!this.enabledMethods().includes(input.method))
      throw new IntegrationError(`AppyPay: método ${input.method} não activado`, 'VALIDATION', 'APPYPAY');
    if (input.currency !== 'AOA') throw new IntegrationError('AppyPay: apenas AOA', 'VALIDATION', 'APPYPAY');
    if (!/^[A-Za-z0-9]{1,15}$/.test(input.merchantTransactionId))
      throw new IntegrationError(
        'AppyPay: merchantTransactionId inválido (máx. 15 alfanuméricos)',
        'VALIDATION',
        'APPYPAY',
      );
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0)
      throw new IntegrationError('AppyPay: montante inválido', 'VALIDATION', 'APPYPAY');
    let paymentInfo: Record<string, string>;
    if (input.method === 'GPO') {
      const phone = (input.phoneNumber ?? '').replace(/\D/g, '').replace(/^244/, '');
      if (!/^9\d{8}$/.test(phone))
        throw new IntegrationError(
          'AppyPay: telefone obrigatório (9 dígitos) para GPO',
          'VALIDATION',
          'APPYPAY',
        );
      paymentInfo = { phoneNumber: phone };
    } else {
      if (
        !input.reference ||
        !/^\d{1,20}$/.test(input.reference.number) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(input.reference.dueDate)
      )
        throw new IntegrationError('AppyPay: REF exige referenceNumber e dueDate', 'VALIDATION', 'APPYPAY');
      paymentInfo = { referenceNumber: input.reference.number, dueDate: input.reference.dueDate };
    }
    const body = {
      amount: Number((input.amountMinor / 100).toFixed(2)),
      currency: 'AOA',
      description: sanitizeChargeDescription(input.description),
      merchantTransactionId: input.merchantTransactionId,
      paymentMethod: this.cfg.methodKeys[input.method],
      paymentInfo,
    };
    const { status, json } = await this.request('POST', this.chargesPath, body);
    if (status >= 500)
      throw new IntegrationError(
        `AppyPay: erro do fornecedor (HTTP ${status})`,
        'TIMEOUT_UNKNOWN',
        'APPYPAY',
        { status },
      );
    if (status === 429)
      throw new IntegrationError('AppyPay: limite de pedidos', 'RATE_LIMIT', 'APPYPAY', { status });
    // 409 = merchantTransactionId já existe (doc. oficial): a cobrança original pode existir — estado desconhecido,
    // aguarda webhook (que traz o id) para confirmar; nunca se cria outra.
    if (status === 409)
      throw new IntegrationError('AppyPay: merchantTransactionId já existe', 'TIMEOUT_UNKNOWN', 'APPYPAY', {
        status,
      });
    if (status >= 400) return { ...this.parseCharge(status, json), status: 'FAILED' };
    const r = this.parseCharge(status, json);
    // A resposta de criação indica aceitação (code 101), nunca pagamento: o crédito exige consulta dedicada.
    return { ...r, status: r.status === 'FAILED' ? 'FAILED' : 'PENDING' };
  }

  async getCharge(ref: { providerChargeId: string; merchantTransactionId: string }): Promise<ChargeResult> {
    if (!ref.providerChargeId)
      throw new IntegrationError('AppyPay: consulta exige o id da cobrança', 'VALIDATION', 'APPYPAY');
    const { status, json } = await this.request(
      'GET',
      `${this.chargesPath}/${encodeURIComponent(ref.providerChargeId)}`,
    );
    if (status === 404) return { status: 'UNKNOWN', raw: sanitize(json), httpStatus: 404 };
    if (status === 429)
      throw new IntegrationError('AppyPay: limite de pedidos', 'RATE_LIMIT', 'APPYPAY', { status });
    if (status >= 500)
      throw new IntegrationError(`AppyPay: erro do fornecedor (HTTP ${status})`, 'RETRYABLE', 'APPYPAY', {
        status,
      });
    if (status >= 400)
      throw new IntegrationError(
        `AppyPay: consulta recusada (HTTP ${status})`,
        status === 401 || status === 403 ? 'AUTH' : 'PERMANENT',
        'APPYPAY',
        { status },
      );
    return this.parseCharge(status, json);
  }
}
