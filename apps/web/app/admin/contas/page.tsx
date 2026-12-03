'use client';
import { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingBlock,
  Modal,
  PageHeader,
  Select,
  Table,
  Td,
  Toast,
  Field,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export default function Contas() {
  const accs = useApi<any[]>('/admin/accounts');
  const orgs = useApi<any[]>('/admin/organizations');
  const [map, setMap] = useState<any>(null);
  const [org, setOrg] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const run = async (fn: () => Promise<any>, ok: (r: any) => string) => {
    setBusy(true);
    try {
      const r = await fn();
      setToast({ m: ok(r), t: 'success' });
      accs.reload();
      setMap(null);
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    } finally {
      setBusy(false);
    }
  };
  if (accs.loading) return <LoadingBlock />;
  if (accs.error) return <ErrorState error={accs.error} onRetry={accs.reload} />;
  return (
    <>
      <PageHeader
        title="Contas publicitárias"
        description="Uma conta por anunciante, associada à estrutura da agência. Métodos de pagamento externos são geridos nos gestores oficiais."
        actions={
          <Button
            loading={busy}
            onClick={() =>
              run(
                () => api.post('/admin/accounts/discover', { provider: 'META' }),
                (r) => `${r.imported} conta(s) importada(s) (${r.mode}).`,
              )
            }
          >
            Importar contas Meta
          </Button>
        }
      />
      <Card>
        <Table head={['Conta', 'ID externo', 'Moeda/fuso', 'Estado', 'Saúde', 'Anunciante', '']}>
          {accs.data!.map((a) => (
            <tr key={a.id}>
              <Td className="font-medium">
                {a.name}
                {a.isInitial && (
                  <Badge tone="blue" className="ml-1">
                    conta inicial
                  </Badge>
                )}
              </Td>
              <Td>{a.externalId}</Td>
              <Td>
                {a.currency} · {a.timezone ?? '—'}
              </Td>
              <Td>{a.status}</Td>
              <Td>
                <Badge tone={a.health === 'OK' ? 'green' : a.health === 'ERROR' ? 'red' : 'amber'}>
                  {a.health}
                </Badge>
                <span className="block text-[11px] text-slate-400">
                  {formatDateTime(a.lastHealthCheckAt)}
                </span>
              </Td>
              <Td>
                {a.organizations
                  .filter(Boolean)
                  .map((o: any) => o.name)
                  .join(', ') || '—'}
              </Td>
              <Td>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setMap(a);
                    setOrg('');
                  }}
                >
                  Mapear
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
        {!accs.data!.length && (
          <div className="p-5">
            <Alert tone="info">
              Nenhuma conta importada. Use &quot;Importar contas Meta&quot; (requer System User configurado,
              ou modo mock).
            </Alert>
          </div>
        )}
      </Card>
      <Modal
        open={!!map}
        onClose={() => setMap(null)}
        title={`Mapear ${map?.name ?? ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMap(null)}>
              Cancelar
            </Button>
            <Button
              loading={busy}
              disabled={!org}
              onClick={() =>
                run(
                  () => api.post('/admin/accounts/map', { organizationId: org, adAccountId: map.id }),
                  () => 'Mapeamento guardado.',
                )
              }
            >
              Guardar
            </Button>
          </>
        }
      >
        <Field label="Anunciante (organização)" htmlFor="org">
          <Select id="org" value={org} onChange={(e) => setOrg(e.target.value)}>
            <option value="">Escolha…</option>
            {(orgs.data ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        <p className="mt-3 text-xs text-slate-500">Uma conta não pode ser partilhada entre anunciantes.</p>
      </Modal>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
