'use client';
import { useState } from 'react';
import { Download } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Table,
  Td,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDateTime, formatKz, newIdempotencyKey } from '@/lib/utils';
import { RefundPolicyCard } from '@/components/admin/refund-policy-card';

export default function Financeiro() {
  const rec = useApi<any>('/admin/finance/reconciliation');
  const pays = useApi<any[]>('/admin/finance/payments');
  const ledger = useApi<any[]>('/admin/finance/ledger');
  const fx = useApi<any[]>('/admin/finance/fx');
  const fees = useApi<any[]>('/admin/finance/fee-rules');
  const adjs = useApi<any[]>('/admin/finance/adjustments');
  const orgs = useApi<any[]>('/admin/organizations');
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const [adj, setAdj] = useState({ organizationId: '', amountKz: '', reason: '' });
  const [fxForm, setFx] = useState({ currency: 'USD', rate: '', source: '', validHours: 24 });
  const [fee, setFee] = useState({
    name: '',
    feePct: '',
    fixedKz: '0',
    taxPct: '0',
    taxBase: 'FEE',
    minKz: '1000',
    maxKz: '5000000',
    maxDays: 90,
  });
  const run = async (fn: () => Promise<any>, ok: string, reload: (() => void)[]) => {
    try {
      const r = await fn();
      setToast({
        m: r?.status === 'PENDING_APPROVAL' ? 'Ajuste acima do limiar: aguarda segundo aprovador.' : ok,
        t: 'success',
      });
      reload.forEach((f) => f());
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    }
  };
  if (rec.loading) return <LoadingBlock />;
  if (rec.error) return <ErrorState error={rec.error} onRetry={rec.reload} />;
  const r = rec.data;
  return (
    <>
      <PageHeader
        title="Financeiro"
        description="Ledger imutável: nenhum saldo é editado directamente."
        actions={
          <a
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium hover:bg-slate-50"
            href="/api/admin/finance/export.csv"
          >
            <Download className="h-4 w-4" /> Exportar ledger
          </a>
        }
      />
      <Card className="mb-6">
        <CardHeader title="Reconciliação" />
        <CardBody className="space-y-2 text-sm">
          <p>
            {r.walletsChecked} carteiras verificadas · deriva: <b>{r.drift.length}</b> · lançamentos
            desequilibrados: <b>{r.unbalancedEntries.length}</b> · webhooks falhados:{' '}
            <b>{r.failedWebhooks}</b>
          </p>
          {r.drift.length === 0 && r.unbalancedEntries.length === 0 ? (
            <Alert tone="success">Ledger equilibrado e caches coerentes.</Alert>
          ) : (
            <Alert tone="error">Divergências detectadas — investigar antes de qualquer ajuste.</Alert>
          )}
          {r.mismatchedPayments.map((p: any) => (
            <div key={p.id} className="flex items-center justify-between rounded bg-red-50 px-3 py-2">
              <span>
                {p.merchantTransactionId} · {formatKz(p.amountMinor)} · {p.lastError}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  run(() => api.post(`/admin/finance/payments/${p.id}/verify`), 'Re-verificado.', [
                    rec.reload,
                    pays.reload,
                  ])
                }
              >
                Re-verificar
              </Button>
            </div>
          ))}
          {r.stalePayments.length > 0 && (
            <p className="text-amber-700">
              {r.stalePayments.length} pagamento(s) pendente(s) há mais de 24 h.
            </p>
          )}
        </CardBody>
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Cobranças" />
          <Table head={['Data', 'Ref.', 'Método', 'Montante', 'Estado', 'Ambiente']}>
            {(pays.data ?? []).slice(0, 50).map((p) => (
              <tr key={p.id}>
                <Td>{formatDateTime(p.createdAt)}</Td>
                <Td>{p.merchantTransactionId}</Td>
                <Td>{p.method}</Td>
                <Td>{formatKz(p.amountMinor)}</Td>
                <Td>
                  <Badge
                    tone={
                      p.status === 'SUCCEEDED'
                        ? 'green'
                        : p.status === 'MISMATCH' || p.status === 'FAILED'
                          ? 'red'
                          : 'amber'
                    }
                  >
                    {p.status}
                  </Badge>
                </Td>
                <Td>{p.environment}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card>
          <CardHeader title="Ledger (recentes)" />
          <Table head={['Data', 'Tipo', 'Linhas']}>
            {(ledger.data ?? []).slice(0, 40).map((e) => (
              <tr key={e.id}>
                <Td>{formatDateTime(e.createdAt)}</Td>
                <Td>{e.type}</Td>
                <Td className="text-xs">
                  {e.lines.map((l: any) => `${l.account} ${formatKz(l.amountMinor)}`).join(' · ')}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Ajuste auditado" description="Acima de 100.000 Kz exige segundo aprovador." />
          <CardBody className="space-y-3">
            <Field label="Organização" htmlFor="ao">
              <Select
                id="ao"
                value={adj.organizationId}
                onChange={(e) => setAdj({ ...adj, organizationId: e.target.value })}
              >
                <option value="">Escolha…</option>
                {(orgs.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Montante (Kz, negativo para débito)" htmlFor="aa">
              <Input
                id="aa"
                value={adj.amountKz}
                onChange={(e) => setAdj({ ...adj, amountKz: e.target.value })}
              />
            </Field>
            <Field label="Motivo" htmlFor="ar">
              <Input
                id="ar"
                value={adj.reason}
                onChange={(e) => setAdj({ ...adj, reason: e.target.value })}
              />
            </Field>
            <Button
              onClick={() =>
                run(
                  () =>
                    api.post('/admin/finance/adjustments', {
                      organizationId: adj.organizationId,
                      amountMinor: Math.round(Number(adj.amountKz.replace(',', '.')) * 100),
                      reason: adj.reason,
                      idempotencyKey: newIdempotencyKey('adj'),
                    }),
                  'Ajuste aplicado.',
                  [rec.reload, ledger.reload, adjs.reload],
                )
              }
            >
              Registar ajuste
            </Button>
            {(adjs.data ?? [])
              .filter((a) => a.status === 'PENDING')
              .map((a) => (
                <div
                  key={a.key}
                  className="flex items-center justify-between rounded bg-amber-50 px-3 py-2 text-xs"
                >
                  <span>
                    {formatKz(a.amountMinor)} · {a.reason}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      run(() => api.post(`/admin/finance/adjustments/${a.key}/approve`), 'Aprovado.', [
                        adjs.reload,
                        ledger.reload,
                      ])
                    }
                  >
                    Aprovar
                  </Button>
                </div>
              ))}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Cotações (AOA por unidade)" description="Manual auditada; nunca inventada." />
          <CardBody className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Moeda" htmlFor="fc">
                <Input
                  id="fc"
                  maxLength={3}
                  value={fxForm.currency}
                  onChange={(e) => setFx({ ...fxForm, currency: e.target.value.toUpperCase() })}
                />
              </Field>
              <Field label="Taxa" htmlFor="fr">
                <Input
                  id="fr"
                  placeholder="912.500000"
                  value={fxForm.rate}
                  onChange={(e) => setFx({ ...fxForm, rate: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Fonte" htmlFor="fs">
              <Input
                id="fs"
                placeholder="BNA — taxa de referência"
                value={fxForm.source}
                onChange={(e) => setFx({ ...fxForm, source: e.target.value })}
              />
            </Field>
            <Field label="Validade (horas)" htmlFor="fv">
              <Input
                id="fv"
                type="number"
                value={fxForm.validHours}
                onChange={(e) => setFx({ ...fxForm, validHours: Number(e.target.value) })}
              />
            </Field>
            <Button
              onClick={() =>
                run(() => api.post('/admin/finance/fx', fxForm), 'Cotação registada.', [fx.reload])
              }
            >
              Registar cotação
            </Button>
            <ul className="text-xs text-slate-600">
              {(fx.data ?? []).slice(0, 5).map((f) => (
                <li key={f.id}>
                  {f.currency} {f.rate} · {f.source} ·{' '}
                  {f.valid ? <Badge tone="green">válida</Badge> : <Badge>expirada</Badge>}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Regras de taxas (versionadas)" />
          <CardBody className="space-y-3">
            {(fees.data ?? []).slice(0, 3).map((f) => (
              <p key={f.id} className="text-xs">
                v{f.version} {f.active && <Badge tone="green">activa</Badge>}{' '}
                {f.illustrative && <Badge tone="amber">ilustrativa</Badge>} · {f.feeBps / 100}% +{' '}
                {formatKz(f.fixedFeeMinor)} · imposto {f.taxBps / 100}% ({f.taxBase})
              </p>
            ))}
            <Field label="Nome" htmlFor="fn">
              <Input id="fn" value={fee.name} onChange={(e) => setFee({ ...fee, name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Taxa %" htmlFor="fp">
                <Input
                  id="fp"
                  value={fee.feePct}
                  onChange={(e) => setFee({ ...fee, feePct: e.target.value })}
                />
              </Field>
              <Field label="Fixa Kz" htmlFor="ff">
                <Input
                  id="ff"
                  value={fee.fixedKz}
                  onChange={(e) => setFee({ ...fee, fixedKz: e.target.value })}
                />
              </Field>
              <Field label="Imposto %" htmlFor="ft">
                <Input
                  id="ft"
                  value={fee.taxPct}
                  onChange={(e) => setFee({ ...fee, taxPct: e.target.value })}
                />
              </Field>
              <Field label="Base" htmlFor="fb">
                <Select
                  id="fb"
                  value={fee.taxBase}
                  onChange={(e) => setFee({ ...fee, taxBase: e.target.value })}
                >
                  <option value="FEE">Taxa</option>
                  <option value="TOTAL">Total</option>
                </Select>
              </Field>
              <Field label="Mín./dia Kz" htmlFor="fmi">
                <Input
                  id="fmi"
                  value={fee.minKz}
                  onChange={(e) => setFee({ ...fee, minKz: e.target.value })}
                />
              </Field>
              <Field label="Máx./dia Kz" htmlFor="fma">
                <Input
                  id="fma"
                  value={fee.maxKz}
                  onChange={(e) => setFee({ ...fee, maxKz: e.target.value })}
                />
              </Field>
            </div>
            <Button
              onClick={() =>
                run(
                  () =>
                    api.post('/admin/finance/fee-rules', {
                      name: fee.name,
                      feeBps: Math.round(Number(fee.feePct) * 100),
                      fixedFeeMinor: Math.round(Number(fee.fixedKz) * 100),
                      taxBps: Math.round(Number(fee.taxPct) * 100),
                      taxBase: fee.taxBase,
                      minDailyMinor: Math.round(Number(fee.minKz) * 100),
                      maxDailyMinor: Math.round(Number(fee.maxKz) * 100),
                      maxDays: fee.maxDays,
                      illustrative: false,
                    }),
                  'Nova versão activa.',
                  [fees.reload],
                )
              }
            >
              Publicar nova versão
            </Button>
          </CardBody>
        </Card>
      </div>
      <RefundPolicyCard onToast={(m, t) => setToast({ m, t })} />
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
