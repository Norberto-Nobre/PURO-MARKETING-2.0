'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { DESTINATION_LABEL, OBJECTIVE_LABEL, STATUS_LABEL } from '@/lib/labels';
import { formatDate, formatDateTime, formatKz, formatNumber } from '@/lib/utils';

export default function Detalhe({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { data: c, error, loading, reload } = useApi<any>(`/campaigns/${id}`);
  const metrics = useApi<any>(`/campaigns/${id}/metrics`);
  const [confirm, setConfirm] = useState<null | 'pause' | 'cancel'>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const d = c.submitted?.data ?? c.draft ?? {};
  const act = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      setToast({ m: ok, t: 'success' });
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  const editable = ['RASCUNHO', 'ALTERACOES_SOLICITADAS'].includes(c.status);
  return (
    <>
      <PageHeader
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} />{' '}
            {c.external.mock && <Badge tone="blue">Modo mock — sem anúncio real</Badge>}
          </span>
        }
        actions={
          <>
            {editable && (
              <Link href={`/app/campanhas/${id}/editar`}>
                <Button>{c.status === 'RASCUNHO' ? 'Continuar rascunho' : 'Corrigir e reenviar'}</Button>
              </Link>
            )}
            {['ACTIVA', 'AGENDADA', 'EM_ANALISE_EXTERNA'].includes(c.status) && (
              <Button variant="secondary" onClick={() => setConfirm('pause')}>
                Pausar
              </Button>
            )}
            {c.status === 'PAUSADA' && (
              <Button
                variant="secondary"
                loading={busy}
                onClick={() =>
                  act(
                    () => api.post(`/campaigns/${id}/request-reactivation`),
                    'Pedido de reactivação enviado à equipa.',
                  )
                }
              >
                Solicitar reactivação
              </Button>
            )}
            {['RASCUNHO', 'AGUARDANDO_PAGAMENTO', 'AGUARDANDO_APROVACAO', 'ALTERACOES_SOLICITADAS'].includes(
              c.status,
            ) && (
              <Button variant="ghost" onClick={() => setConfirm('cancel')}>
                Cancelar
              </Button>
            )}
            <Button
              variant="secondary"
              loading={busy}
              onClick={() =>
                act(async () => {
                  const r = await api.post(`/campaigns/${id}/duplicate`);
                  router.push(`/app/campanhas/${r.id}/editar`);
                }, 'Campanha duplicada.')
              }
            >
              Duplicar
            </Button>
          </>
        }
      />
      {c.status === 'ALTERACOES_SOLICITADAS' && c.lastDecision?.reason && (
        <Alert tone="warning" className="mb-4" title="A Puro Marketing pediu alterações">
          {c.lastDecision.reason}
        </Alert>
      )}
      {c.status === 'REJEITADA_INTERNA' && (
        <Alert tone="error" className="mb-4" title="Campanha rejeitada">
          {c.lastDecision?.reason} O montante reservado foi libertado para o saldo.
        </Alert>
      )}
      {c.status === 'AGUARDANDO_PAGAMENTO' && c.payment && (
        <Alert tone="info" className="mb-4" title="A aguardar confirmação do pagamento">
          {c.payment.reference ? (
            <>
              Entidade {c.payment.reference.entity} · Referência {c.payment.reference.number} ·{' '}
            </>
          ) : null}
          Montante {formatKz(c.payment.amountMinor)}. Nenhum anúncio é criado antes da confirmação.{' '}
          <button
            className="underline"
            onClick={() =>
              act(() => api.post(`/payments/${c.payment.id}/refresh`), 'Estado do pagamento actualizado.')
            }
          >
            Verificar agora
          </button>
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Resumo" />
          <CardBody>
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-slate-500">Objectivo</dt>
                <dd className="font-medium">{OBJECTIVE_LABEL[d.objective] ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Destino</dt>
                <dd className="font-medium">{DESTINATION_LABEL[d.destination] ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Período</dt>
                <dd className="font-medium">
                  {d.startDate ? `${formatDate(d.startDate)} a ${formatDate(d.endDate)}` : '—'}
                  {c.submitted?.days ? ` (${c.submitted.days} dias)` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Valor diário médio</dt>
                <dd className="font-medium">{formatKz(d.dailyMinor)}</dd>
              </div>
              {c.submitted && (
                <>
                  <div>
                    <dt className="text-slate-500">Mídia</dt>
                    <dd className="font-medium">{formatKz(c.submitted.mediaMinor)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Taxa PM2.0 + impostos</dt>
                    <dd className="font-medium">{formatKz(c.submitted.feeMinor + c.submitted.taxMinor)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Total</dt>
                    <dd className="font-semibold">{formatKz(c.submitted.totalMinor)}</dd>
                  </div>
                </>
              )}
              {c.reservation && (
                <div>
                  <dt className="text-slate-500">Reserva</dt>
                  <dd className="font-medium">
                    {formatKz(c.reservation.amountMinor)} · consumido {formatKz(c.reservation.consumedMinor)}{' '}
                    · libertado {formatKz(c.reservation.releasedMinor)}
                  </dd>
                </div>
              )}
              <div className="sm:col-span-2">
                <dt className="text-slate-500">Texto</dt>
                <dd className="whitespace-pre-wrap">{d.primaryText ?? '—'}</dd>
              </div>
            </dl>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Aprovação e plataforma" />
          <CardBody className="space-y-3 text-sm">
            <p>
              <span className="text-slate-500">Puro Marketing:</span>{' '}
              <b>
                {[
                  'APROVADA',
                  'EM_PUBLICACAO',
                  'EM_ANALISE_EXTERNA',
                  'AGENDADA',
                  'ACTIVA',
                  'PAUSADA',
                  'CONCLUIDA',
                  'REJEITADA_EXTERNA',
                ].includes(c.status)
                  ? 'Aprovada'
                  : c.status === 'REJEITADA_INTERNA'
                    ? 'Rejeitada'
                    : c.status === 'AGUARDANDO_APROVACAO'
                      ? 'Em avaliação'
                      : '—'}
              </b>
            </p>
            <p>
              <span className="text-slate-500">Análise externa:</span>{' '}
              <b>{c.platform[0]?.reviewStatus ?? (c.status === 'EM_ANALISE_EXTERNA' ? 'Em análise' : '—')}</b>
            </p>
            <p>
              <span className="text-slate-500">Veiculação:</span>{' '}
              <b>
                {c.status === 'ACTIVA'
                  ? 'A veicular'
                  : c.status === 'PAUSADA'
                    ? 'Pausada'
                    : c.status === 'CONCLUIDA'
                      ? 'Terminada'
                      : 'Ainda não'}
              </b>
            </p>
            {c.platform[0]?.lastSyncAt && (
              <p className="text-xs text-slate-500">
                Sincronizado: {formatDateTime(c.platform[0].lastSyncAt)}
              </p>
            )}
            <p className="text-xs text-slate-500">
              A aprovação da Puro Marketing não substitui a análise da plataforma.
            </p>
          </CardBody>
        </Card>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Cronologia" />
          <ol className="space-y-3 px-5 py-4">
            {c.timeline.map((t: any, i: number) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" />
                <div>
                  <p className="font-medium">{STATUS_LABEL[t.to] ?? t.to}</p>
                  <p className="text-xs text-slate-500">
                    {formatDateTime(t.at)}
                    {t.reason ? ` — ${t.reason}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </Card>
        <Card>
          <CardHeader
            title="Métricas"
            description={
              metrics.data?.lastSyncAt
                ? `Última sincronização ${formatDateTime(metrics.data.lastSyncAt)}`
                : 'Disponíveis após veiculação'
            }
          />
          {metrics.data?.rows?.length ? (
            <Table head={['Data', 'Gasto', 'Impressões', 'Cliques', 'Conversas']}>
              {metrics.data.rows.map((r: any) => (
                <tr key={r.date}>
                  <Td>{formatDate(r.date)}</Td>
                  <Td>
                    {r.currency === 'AOA'
                      ? formatKz(r.spendMinor)
                      : `${(r.spendMinor / 100).toFixed(2)} ${r.currency}`}
                  </Td>
                  <Td>{formatNumber(r.impressions)}</Td>
                  <Td>{formatNumber(r.clicks)}</Td>
                  <Td>{formatNumber(r.conversations)}</Td>
                </tr>
              ))}
            </Table>
          ) : (
            <CardBody>
              <p className="text-sm text-slate-500">Sem métricas ainda.</p>
            </CardBody>
          )}
          {metrics.data?.mock && (
            <CardBody>
              <Badge tone="blue">Dados mock</Badge>
            </CardBody>
          )}
        </Card>
      </div>
      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'pause' ? 'Pausar campanha?' : 'Cancelar campanha?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Voltar
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() =>
                act(
                  () => api.post(`/campaigns/${id}/${confirm}`),
                  confirm === 'pause'
                    ? 'Campanha pausada.'
                    : 'Campanha cancelada; valores reservados libertados.',
                )
              }
            >
              {confirm === 'pause' ? 'Pausar' : 'Cancelar campanha'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          {confirm === 'pause'
            ? 'Os anúncios deixam de ser veiculados. Reactivar requer pedido à equipa.'
            : 'A campanha será cancelada e o montante reservado volta ao saldo disponível.'}
        </p>
      </Modal>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
