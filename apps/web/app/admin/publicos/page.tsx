'use client';
import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  ErrorState,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Table,
  Td,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { AudienceTabs } from '@/components/admin/audience-tabs';
import { OBJECTIVE_LABEL } from '@/lib/labels';

export default function Publicos() {
  const { data, error, loading, reload } = useApi<any[]>('/admin/audiences');
  const [q, setQ] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const list = useMemo(
    () => (data ?? []).filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase())),
    [data, q],
  );
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const act = async (fn: () => Promise<any>, ok: string) => {
    try {
      await fn();
      setToast({ m: ok, t: 'success' });
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    }
  };
  const nonCountry = (data ?? []).filter((t) => t.status === 'PUBLISHED' && t.data?.geoMode !== 'COUNTRY');
  const applyAngola = () => {
    if (
      !window.confirm(
        `Criar e publicar uma nova versão com Angola (todo o país) para ${nonCountry.length} público(s)? As campanhas já submetidas mantêm a segmentação congelada.`,
      )
    )
      return;
    const reason = window.prompt('Motivo (auditado):');
    if (!reason || reason.trim().length < 5) return;
    act(
      () => api.post('/admin/audiences/apply-angola', { confirm: true, reason }),
      'Novas versões publicadas com localização Angola.',
    );
  };
  return (
    <>
      <PageHeader
        title="PM Audience Engine"
        description={`${data!.length} modelos versionados. Localização por defeito: Angola (todo o país). Interesses e locais externos só são usados depois de validados pela API oficial — nunca IDs inventados.`}
        actions={
          <div className="flex flex-wrap gap-2">
            {nonCountry.length > 0 && (
              <Button variant="secondary" onClick={applyAngola}>
                Aplicar Angola ({nonCountry.length})
              </Button>
            )}
            <Input
              aria-label="Filtrar"
              placeholder="Filtrar"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        }
      />
      <AudienceTabs />
      <Card>
        <Table head={['Template', 'Categoria', 'Recomendado', 'Geo', 'Regulado', 'Estado', '']}>
          {list.map((t) => (
            <tr key={t.id}>
              <Td className="font-medium">
                {t.name}
                <span className="block text-[11px] text-slate-400">
                  {t.slug} · v{t.latestVersion}
                </span>
              </Td>
              <Td>{t.category}</Td>
              <Td>{OBJECTIVE_LABEL[t.data?.recommendedObjective] ?? '—'}</Td>
              <Td>
                {t.data?.geoMode}
                {t.data?.geoRadiusKm ? ` ${t.data.geoRadiusKm} km` : ''}
              </Td>
              <Td>{t.data?.regulated !== 'NONE' ? <Badge tone="amber">{t.data?.regulated}</Badge> : '—'}</Td>
              <Td>
                <Badge tone={t.status === 'PUBLISHED' ? 'green' : t.status === 'ARCHIVED' ? 'gray' : 'amber'}>
                  {t.status}
                </Badge>
              </Td>
              <Td className="space-x-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () =>
                    setPreview(await api.post(`/admin/audiences/${t.slug}/preview`, { province: 'Luanda' }))
                  }
                >
                  Testar
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEdit({ ...t.data, slug: t.slug, name: t.name, category: t.category })}
                >
                  Editar
                </Button>
                {t.status !== 'PUBLISHED' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => act(() => api.post(`/admin/audiences/${t.slug}/publish`), 'Publicado.')}
                  >
                    Publicar
                  </Button>
                )}
                {t.status !== 'ARCHIVED' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => act(() => api.post(`/admin/audiences/${t.slug}/archive`), 'Arquivado.')}
                  >
                    Arquivar
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={!!preview} onClose={() => setPreview(null)} title="Pré-visualização técnica">
        <pre className="max-h-96 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">
          {JSON.stringify(preview, null, 2)}
        </pre>
      </Modal>
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={`Nova versão: ${edit?.name ?? ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEdit(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                act(async () => {
                  await api.post('/admin/audiences', {
                    slug: edit.slug,
                    name: edit.name,
                    category: edit.category,
                    aliases: edit.aliases ?? [],
                    objectives: edit.objectives,
                    recommendedObjective: edit.recommendedObjective,
                    intent: edit.intent ?? '',
                    geoMode: edit.geoMode,
                    geoRadiusKm: edit.geoRadiusKm ?? null,
                    regulated: edit.regulated ?? 'NONE',
                    providerRules: edit.providerRules ?? {},
                  });
                  setEdit(null);
                }, 'Versão criada (rascunho). Publique para activar.')
              }
            >
              Guardar versão
            </Button>
          </>
        }
      >
        {edit && (
          <CardBody className="space-y-3 p-0 text-sm">
            <label className="block">
              Nome
              <Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <label className="block">
              Raio (km)
              <Input
                type="number"
                value={edit.geoRadiusKm ?? ''}
                onChange={(e) =>
                  setEdit({ ...edit, geoRadiusKm: e.target.value ? Number(e.target.value) : null })
                }
              />
            </label>
            <label className="block">
              Intenção
              <Input
                value={edit.intent ?? ''}
                onChange={(e) => setEdit({ ...edit, intent: e.target.value })}
              />
            </label>
            <p className="text-xs text-slate-500">A versão anterior mantém-se nas campanhas já aprovadas.</p>
          </CardBody>
        )}
      </Modal>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
