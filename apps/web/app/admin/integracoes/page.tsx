'use client';
import { useState } from 'react';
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
  Modal,
  PageHeader,
  Select,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { INTEGRATION_LABEL } from '@/lib/labels';

export default function Integracoes() {
  const { data, error, loading, reload } = useApi<any>('/admin/settings');
  const [ks, setKs] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [pauseAll, setPauseAll] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [provider, setProvider] = useState('');
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const run = async (fn: () => Promise<any>, ok: string) => {
    try {
      await fn();
      setToast({ m: ok, t: 'success' });
      setKs(null);
      setPauseAll(false);
      setReason('');
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    }
  };
  return (
    <>
      <PageHeader
        title="Integrações e interruptores"
        description={`Ambiente: ${data.environment.appEnv}. Segredos nunca são mostrados — apenas configurado/não configurado.`}
      />
      <Card className="mb-6">
        <CardHeader
          title="Interruptores de publicação"
          description="Bloqueiam NOVAS publicações. Pausar campanhas existentes é uma acção separada."
        />
        <CardBody className="flex flex-wrap gap-3">
          {Object.entries(data.killSwitch).map(([k, v]) => (
            <Button
              key={k}
              variant={v ? 'danger' : 'secondary'}
              onClick={() => setKs({ scope: k, block: !v })}
            >
              {k}: {v ? 'BLOQUEADO' : 'livre'}
            </Button>
          ))}
          <Button variant="danger" onClick={() => setPauseAll(true)}>
            Pausar campanhas em veiculação…
          </Button>
        </CardBody>
      </Card>
      {data.metaBusiness && (
        <Card className="mb-6">
          <CardHeader
            title="Meta — conta da Puro Marketing (só leitura)"
            description="Definida por variáveis de ambiente. A Página oficial nunca substitui a Página de um cliente; a conta inicial não limita outras contas."
          />
          <CardBody>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {[
                ['Estado inicial dos objectos', data.metaBusiness.defaultStatus],
                [
                  'Taxa de recurso AOA/USD',
                  data.metaBusiness.exchangeRateFallback ?? 'Não configurada (usa só cotações do Financeiro)',
                ],
                ['Business Manager', data.metaBusiness.businessManagerId ?? 'Não configurado'],
                ['Conta de anúncios inicial', data.metaBusiness.initialAdAccountId ?? 'Não configurada'],
                ['Página oficial Puro Marketing', data.metaBusiness.officialPageId ?? 'Não configurada'],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg border border-slate-200 p-3">
                  <dt className="text-xs text-slate-500">{k}</dt>
                  <dd className="font-medium text-slate-800">{v}</dd>
                </div>
              ))}
            </dl>
          </CardBody>
        </Card>
      )}
      <Card className="mb-6">
        <CardHeader title="Flags de ambiente (só leitura)" />
        <CardBody className="flex flex-wrap gap-2 text-sm">
          {Object.entries(data.flags).map(([k, v]) => (
            <Badge key={k} tone={v ? 'green' : 'gray'}>
              {k}={String(v)}
            </Badge>
          ))}
        </CardBody>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        {Object.entries(data.integrations).map(([k, v]: any) => {
          const st = INTEGRATION_LABEL[v.status];
          return (
            <Card key={k}>
              <CardHeader
                title={k}
                action={<Badge tone={st?.tone ?? 'gray'}>{st?.label ?? v.status}</Badge>}
              />
              <CardBody className="space-y-1 text-xs text-slate-600">
                {v.mode && (
                  <p>
                    Modo: <b>{v.mode}</b>
                    {v.environment ? ` · ${v.environment}` : ''}
                  </p>
                )}
                {v.graphVersion !== undefined && <p>Graph API: {v.graphVersion ?? 'não definida'}</p>}
                {v.methods && (
                  <p>
                    Métodos:{' '}
                    {Object.entries(v.methods)
                      .map(([m, on]) => `${m}:${on ? 'sim' : 'não'}`)
                      .join(' · ')}
                  </p>
                )}
                {v.missing?.length > 0 && <p className="text-amber-700">Em falta: {v.missing.join(', ')}</p>}
                {v.requirements && (
                  <ul className="list-disc pl-4">
                    {v.requirements.map((r: string) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                )}
                {v.note && <p>{v.note}</p>}
              </CardBody>
            </Card>
          );
        })}
      </div>
      <Card className="mt-6">
        <CardHeader title="URLs para configurar nos portais" />
        <CardBody className="space-y-1 text-sm">
          <p>
            Webhook AppyPay: <code className="break-all">{data.webhookUrls.appypay}</code>
          </p>
          <p>
            Callback OAuth Meta: <code className="break-all">{data.webhookUrls.metaOAuthCallback}</code>
          </p>
        </CardBody>
      </Card>
      <Modal
        open={!!ks}
        onClose={() => setKs(null)}
        title={`${ks?.block ? 'Bloquear' : 'Desbloquear'} publicações (${ks?.scope})`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setKs(null)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              disabled={reason.length < 5}
              onClick={() =>
                run(
                  () =>
                    api.post('/admin/settings/kill-switch', {
                      scope: ks.scope,
                      blockNewPublications: ks.block,
                      confirm: true,
                      reason,
                    }),
                  'Interruptor actualizado.',
                )
              }
            >
              Confirmar
            </Button>
          </>
        }
      >
        <Field label="Motivo (auditado)" htmlFor="r">
          <Input id="r" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Modal>
      <Modal
        open={pauseAll}
        onClose={() => setPauseAll(false)}
        title="Pausar campanhas em veiculação"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPauseAll(false)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              disabled={confirmText !== 'PAUSAR TODAS' || reason.length < 5}
              onClick={() =>
                run(
                  () =>
                    api.post('/admin/settings/pause-all', {
                      provider: provider || undefined,
                      confirm: confirmText,
                      reason,
                    }),
                  'Pedido de pausa executado.',
                )
              }
            >
              Pausar
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Alert tone="warning">
            Acção com impacto em todos os clientes. Escreva PAUSAR TODAS para confirmar.
          </Alert>
          <Field label="Fornecedor" htmlFor="p">
            <Select id="p" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="">Todos</option>
              <option>META</option>
            </Select>
          </Field>
          <Field label="Motivo" htmlFor="r2">
            <Input id="r2" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Field label="Confirmação" htmlFor="c">
            <Input id="c" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
          </Field>
        </div>
      </Modal>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
