'use client';
import { use, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Textarea,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { DESTINATION_LABEL, OBJECTIVE_LABEL, STATUS_LABEL } from '@/lib/labels';
import { formatDate, formatDateTime, formatKz } from '@/lib/utils';
import { useSession } from '@/lib/session';

const SETTLEMENT_CASE: Record<string, string> = {
  REJECTED_BEFORE_DELIVERY: 'Rejeitada antes de iniciar a veiculação',
  CANCELLED_BEFORE_DELIVERY: 'Cancelada antes da publicação/veiculação',
  TECHNICAL_FAILURE_BEFORE_DELIVERY: 'Falha técnica da PM2.0 antes da veiculação',
  CANCELLED_AFTER_START: 'Cancelada depois de iniciar',
  REJECTED_AFTER_DELIVERY: 'Rejeitada pela plataforma depois de iniciar',
  COMPLETED: 'Concluída normalmente',
  COMPLETED_WITHOUT_DELIVERY: 'Período terminado sem veiculação',
};

export default function AdminCampanha({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { me } = useSession();
  const { data: c, error, loading, reload } = useApi<any>(`/admin/campaigns/${id}`);
  const [modal, setModal] = useState<null | 'approve' | 'reject' | 'request-changes' | 'cancel'>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [techFailure, setTechFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const can = (p: string) => me?.user.permissions.includes(p);
  const d = c.submitted?.data ?? {};
  const a = c.submitted?.audience ?? {};
  const act = async (path: string, body: any, ok: string) => {
    setBusy(true);
    try {
      await api.post(`/admin/campaigns/${id}/${path}`, body);
      setToast({ m: ok, t: 'success' });
      setModal(null);
      setReason('');
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const pending = c.status === 'AGUARDANDO_APROVACAO';
  return (
    <>
      <PageHeader
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} /> {c.organization.name} · versão {c.submitted?.version ?? '—'}
          </span>
        }
        actions={
          <>
            {pending && can('campaign.approve') && (
              <Button variant="success" onClick={() => setModal('approve')}>
                <CheckCircle2 className="h-4 w-4" /> Aprovar
              </Button>
            )}
            {pending && can('campaign.request_changes') && (
              <Button variant="secondary" onClick={() => setModal('request-changes')}>
                Pedir alterações
              </Button>
            )}
            {pending && can('campaign.reject') && (
              <Button variant="danger" onClick={() => setModal('reject')}>
                <XCircle className="h-4 w-4" /> Rejeitar
              </Button>
            )}
            {['ACTIVA', 'AGENDADA', 'EM_ANALISE_EXTERNA'].includes(c.status) && can('campaign.pause') && (
              <Button
                variant="secondary"
                loading={busy}
                onClick={() => act('pause', {}, 'Campanha pausada.')}
              >
                Pausar
              </Button>
            )}
            {c.status === 'PAUSADA' && can('campaign.pause') && (
              <Button
                variant="secondary"
                loading={busy}
                onClick={() => act('resume', {}, 'Campanha retomada.')}
              >
                Retomar
              </Button>
            )}
            {c.jobs.some((j: any) => ['NEEDS_INTERVENTION', 'FAILED_RETRYABLE'].includes(j.status)) &&
              can('campaign.reprocess') && (
                <Button
                  variant="secondary"
                  loading={busy}
                  onClick={() => act('reprocess', {}, 'Reprocessamento agendado.')}
                >
                  Reprocessar publicação
                </Button>
              )}
            {['CONCLUIDA', 'CANCELADA', 'REJEITADA_EXTERNA'].includes(c.status) &&
              can('finance.adjust') &&
              c.settlements?.some((s: any) => s.status === 'PENDING') && (
                <Button
                  variant="secondary"
                  loading={busy}
                  onClick={() => act('reconcile', {}, 'Liquidação processada (ver estado abaixo).')}
                >
                  Executar liquidação
                </Button>
              )}
            {[
              'AGUARDANDO_APROVACAO',
              'APROVADA',
              'ERRO_PUBLICACAO',
              'EM_ANALISE_EXTERNA',
              'AGENDADA',
              'ACTIVA',
              'PAUSADA',
            ].includes(c.status) &&
              can('campaign.cancel') && (
                <Button variant="ghost" onClick={() => setModal('cancel')}>
                  Cancelar
                </Button>
              )}
          </>
        }
      />
      {c.diffFromPrevious?.length > 0 && (
        <Alert tone="warning" className="mb-4" title="Alterações face à versão anterior avaliada">
          {c.diffFromPrevious.join(', ')}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Conteúdo e destino" />
          <CardBody className="grid gap-4 sm:grid-cols-[200px_1fr]">
            <div className="aspect-square overflow-hidden rounded-lg bg-slate-100">
              {c.creative ? (
                c.creative.type === 'IMAGE' ? (
                  <img src={c.creative.url} alt="Criativo" className="h-full w-full object-cover" />
                ) : (
                  <video src={c.creative.url} controls className="h-full w-full" />
                )
              ) : (
                <span className="flex h-full items-center justify-center text-xs text-slate-500">
                  Publicação existente
                </span>
              )}
            </div>
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-slate-500">Objectivo / destino</dt>
                <dd>
                  {OBJECTIVE_LABEL[d.objective]} → {DESTINATION_LABEL[d.destination]}{' '}
                  {d.whatsappNumber && `(${d.whatsappNumber})`}{' '}
                  {d.destinationUrl && (
                    <a
                      href={d.destinationUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-brand-600 underline"
                    >
                      {d.destinationUrl}
                    </a>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Texto</dt>
                <dd className="whitespace-pre-wrap">{d.primaryText}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Título / CTA</dt>
                <dd>
                  {d.headline ?? '—'} · {d.callToAction}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Redes</dt>
                <dd>{(d.placements ?? []).join(', ')}</dd>
              </div>
              {c.creative?.width && (
                <div>
                  <dt className="text-slate-500">Dimensões</dt>
                  <dd>
                    {c.creative.width}×{c.creative.height}
                  </dd>
                </div>
              )}
            </dl>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Validação" />
          <ul className="space-y-2 px-5 py-4 text-sm">
            {c.checks.map((k: any) => (
              <li key={k.key} className="flex items-start gap-2">
                {k.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <XCircle className="h-4 w-4 shrink-0 text-red-500" />
                )}
                {k.label}
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Orçamento e pagamento" />
          <CardBody className="space-y-1 text-sm">
            <p>
              {c.submitted?.days} dias · {formatDate(d.startDate)} → {formatDate(d.endDate)}
            </p>
            <p>
              Mídia {formatKz(c.submitted?.mediaMinor)} · Taxa {formatKz(c.submitted?.feeMinor)} · Imposto{' '}
              {formatKz(c.submitted?.taxMinor)}
            </p>
            <p className="font-semibold">
              Total {formatKz(c.submitted?.totalMinor)} (regra v{c.submitted?.feeRuleVersion})
            </p>
            {c.reservation && (
              <p>
                Reserva {c.reservation.status}: {formatKz(c.reservation.amountMinor)} (consumido{' '}
                {formatKz(c.reservation.consumedMinor)}
                {c.reservation.refundedMinor > 0 && `, devolvido ${formatKz(c.reservation.refundedMinor)}`})
              </p>
            )}
            {c.settlements?.map((s: any) => (
              <div key={s.id} className="mt-2 rounded border border-slate-200 p-2 text-xs">
                <p className="font-semibold">
                  Liquidação {s.status === 'SETTLED' ? 'concluída' : 'pendente'}
                  {s.settlementCase && ` · ${SETTLEMENT_CASE[s.settlementCase] ?? s.settlementCase}`}
                </p>
                {s.status === 'PENDING' ? (
                  <p className="text-slate-600">
                    Aguarda a reconciliação do gasto externo (não antes de {formatDateTime(s.settleAfter)}).
                    {s.lastError && (
                      <span className="block text-amber-700">Última tentativa: {s.lastError}</span>
                    )}
                  </p>
                ) : (
                  <p className="text-slate-600">
                    Gasto reconciliado {formatKz(s.reconciledSpendMinor)} · mídia{' '}
                    {formatKz(s.mediaChargeMinor)} · taxa {formatKz(s.feeChargeMinor)} · imposto{' '}
                    {formatKz(s.taxChargeMinor)} · <b>devolvido {formatKz(s.refundMinor)}</b>
                  </p>
                )}
              </div>
            ))}
            {c.payment && (
              <p>
                Pagamento {c.payment.method} {c.payment.status} · {c.payment.environment}
              </p>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Público gerado (técnico)" />
          <CardBody className="space-y-1 text-sm">
            <p>
              Template: <b>{a.templateSlug}</b> · motor v{a.engineVersion}
            </p>
            <p>
              Geo: {a.geo?.mode} {a.geo?.province ?? ''} {a.geo?.radiusKm ? `${a.geo.radiusKm} km` : ''} ·
              idade ≥ {a.ageMin}
            </p>
            <p>
              Estratégia: {a.strategy} {a.regulated !== 'NONE' && <Badge tone="amber">{a.regulated}</Badge>}
            </p>
            {a.warnings?.map((w: string) => (
              <p key={w} className="text-xs text-amber-700">
                {w}
              </p>
            ))}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Conta publicitária" />
          <CardBody className="text-sm">
            {c.account ? (
              <>
                {c.account.name} · {c.account.externalId} · {c.account.currency} ·{' '}
                <Badge tone={c.account.health === 'OK' ? 'green' : 'amber'}>{c.account.health}</Badge>
              </>
            ) : (
              <Alert tone="warning">Sem conta mapeada para esta organização.</Alert>
            )}
          </CardBody>
        </Card>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Decisões e notas internas" />
          <ul className="divide-y text-sm">
            {c.approvals.map((x: any) => (
              <li key={x.id} className="px-5 py-3">
                <b>{x.decision}</b> {x.invalidatedAt && <Badge>Invalidada: {x.invalidReason}</Badge>}
                <p className="text-slate-600">{x.reason}</p>
                {x.internalNote && <p className="text-xs text-slate-500">Nota: {x.internalNote}</p>}
                <p className="text-xs text-slate-400">{formatDateTime(x.at)}</p>
              </li>
            ))}
            {!c.approvals.length && <li className="px-5 py-3 text-slate-500">Sem decisões.</li>}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Publicação" />
          <Table head={['Job', 'Estado', 'Tentativas', 'Erro']}>
            {c.jobs.map((j: any) => (
              <tr key={j.id}>
                <Td>{j.id.slice(-8)}</Td>
                <Td>{j.status}</Td>
                <Td>{j.attempts}</Td>
                <Td className="max-w-[240px] truncate" title={j.lastError}>
                  {j.lastError ?? '—'}
                </Td>
              </tr>
            ))}
          </Table>
          {c.externalObjects.length > 0 && (
            <CardBody className="text-xs text-slate-600">
              {c.externalObjects
                .map((o: any) => `${o.type}:${o.externalId}${o.mock ? ' (mock)' : ''}`)
                .join(' · ')}
            </CardBody>
          )}
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader title="Cronologia" />
        <ol className="space-y-2 px-5 py-4 text-sm">
          {c.timeline.map((t: any, i: number) => (
            <li key={i}>
              <b>{STATUS_LABEL[t.to] ?? t.to}</b> · {t.actor} · {formatDateTime(t.at)}{' '}
              {t.reason && <span className="text-slate-500">— {t.reason}</span>}
            </li>
          ))}
        </ol>
      </Card>
      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={
          {
            approve: 'Aprovar campanha',
            reject: 'Rejeitar campanha',
            'request-changes': 'Pedir alterações',
            cancel: 'Cancelar campanha',
          }[modal ?? 'approve']
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>
              Voltar
            </Button>
            <Button
              variant={modal === 'approve' ? 'success' : 'danger'}
              loading={busy}
              onClick={() =>
                modal === 'cancel'
                  ? act(
                      'cancel',
                      { reason, technicalFailure: techFailure },
                      c.externalObjects.length
                        ? 'Campanha pausada e cancelada; devolução após reconciliação do gasto.'
                        : 'Campanha cancelada e valores devolvidos segundo a política.',
                    )
                  : act(
                      modal!,
                      {
                        versionId: c.submitted.versionId,
                        reason: reason || undefined,
                        internalNote: note || undefined,
                      },
                      'Decisão registada.',
                    )
              }
            >
              Confirmar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {modal === 'approve' ? (
            <Alert tone="info">
              A aprovação é válida apenas para a versão {c.submitted?.version} e para a reserva actual. O
              worker revalida tudo antes de publicar (em PAUSED primeiro).
            </Alert>
          ) : (
            <Field label="Motivo (visível ao cliente)" htmlFor="reason">
              <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
          {modal === 'cancel' && (
            <>
              <Alert tone="info">
                {c.externalObjects.length
                  ? 'Os objectos são pausados na plataforma. A devolução só é feita depois do prazo de reporte e da leitura final do gasto: mídia não consumida devolvida; taxa proporcional à entrega (ou integral se não houve veiculação).'
                  : 'Nada chegou à plataforma: a devolução é imediata segundo a política de devoluções.'}
              </Alert>
              {(c.status === 'ERRO_PUBLICACAO' ||
                c.jobs.some((j: any) => ['NEEDS_INTERVENTION', 'FAILED_RETRYABLE'].includes(j.status))) && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={techFailure}
                    onChange={(e) => setTechFailure(e.target.checked)}
                  />
                  Falha técnica da PM2.0 (devolução integral se não houve veiculação)
                </label>
              )}
            </>
          )}
          {modal !== 'cancel' && (
            <Field label="Nota interna (opcional)" htmlFor="note">
              <Textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          )}
        </div>
      </Modal>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
