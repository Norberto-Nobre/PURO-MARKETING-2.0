import { PaymentMethod } from '@pm2/contracts';
import { FetchLike, IntegrationError, fetchWithTimeout, sanitize } from '../http';
import { ChargeResult, CreateChargeInput, PaymentProvider, normalizeProviderStatus } from './types';

/**
 * Cliente AppyPay API v2.0 (servidor-servidor).
 *
 * ESTADO: CONFIGURADA MAS NÃO VERIFICADA — a documentação oficial não esteve acessível a partir do ambiente de
 * desenvolvimento e não houve credenciais sandbox. Os caminhos e campos seguem a convenção pública conhecida
 * (token OAuth2 client_credentials com "resource"; cobranças em /v2.0/charges) e são configuráveis. Antes da
 * homologação, confirme cada campo com a documentação contratual e ajuste `paths`/mapeamento em docs/INTEGRATIONS-APPYPAY.md.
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

  enabledMethods(): PaymentMethod[] {
    return (Object.keys(this.cfg.methodKeys) as PaymentMethod[]).filter((m) => !!this.cfg.methodKeys[m]);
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

  private parseCharge(input: { merchantTransactionId: string }, status: number, json: any): ChargeResult {
    const rs = json?.responseStatus ?? json?.status ?? {};
    const providerStatus: string | undefined =
      typeof rs === 'string' ? rs : (rs.status ?? json?.status ?? json?.paymentStatus ?? undefined);
    const ref = rs.reference ?? json?.reference ?? {};
    const amount = json?.amount ?? json?.transactionAmount;
    return {
      providerChargeId: json?.id ?? json?.chargeId ?? json?.transactionId ?? undefined,
      merchantTransactionId: json?.merchantTransactionId ?? input.merchantTransactionId,
      providerStatus,
      status: normalizeProviderStatus(providerStatus),
      amountMinor: amount !== undefined && amount !== null ? Math.round(Number(amount) * 100) : undefined,
      currency: json?.currency,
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
    const key = this.cfg.methodKeys[input.method];
    if (!key)
      throw new IntegrationError(`AppyPay: método ${input.method} não activado`, 'VALIDATION', 'APPYPAY');
    if (input.currency !== 'AOA') throw new IntegrationError('AppyPay: apenas AOA', 'VALIDATION', 'APPYPAY');
    if ((input.method === 'GPO' || input.method === 'UMM') && !input.phoneNumber)
      throw new IntegrationError('AppyPay: telefone obrigatório para este método', 'VALIDATION', 'APPYPAY');
    const body: Record<string, unknown> = {
      amount: (input.amountMinor / 100).toFixed(2),
      currency: 'AOA',
      description: input.description.slice(0, 120),
      merchantTransactionId: input.merchantTransactionId,
      paymentMethod: key,
    };
    if (input.phoneNumber)
      body.paymentInfo = { phoneNumber: input.phoneNumber.replace(/\D/g, '').replace(/^244/, '') };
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
    if (status >= 400) {
      const r = this.parseCharge(input, status, json);
      return { ...r, status: 'FAILED' };
    }
    return this.parseCharge(input, status, json);
  }

  async getCharge(ref: { providerChargeId?: string; merchantTransactionId: string }): Promise<ChargeResult> {
    const id = ref.providerChargeId ?? ref.merchantTransactionId;
    const { status, json } = await this.request('GET', `${this.chargesPath}/${encodeURIComponent(id)}`);
    if (status === 404)
      return {
        merchantTransactionId: ref.merchantTransactionId,
        status: 'UNKNOWN',
        raw: sanitize(json),
        httpStatus: 404,
      };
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
    return this.parseCharge(ref, status, json);
  }
}
