'use client';
import { useState } from 'react';
import {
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
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

const ROLES: Record<string, string> = {
  SUPER_ADMIN: 'Super Administrador',
  TRAFFIC_MANAGER: 'Gestor de Tráfego',
  FINANCE: 'Financeiro',
  DESIGNER: 'Designer',
  SUPPORT: 'Suporte',
  EXECUTIVE: 'Direcção',
};
export default function Utilizadores() {
  const [internal, setInternal] = useState('1');
  const { data, error, loading, reload } = useApi<any[]>(`/admin/users?internal=${internal}`);
  const [edit, setEdit] = useState<any>(null);
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const act = async (fn: () => Promise<any>, ok: string) => {
    try {
      await fn();
      setToast({ m: ok, t: 'success' });
      setEdit(null);
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    }
  };
  return (
    <>
      <PageHeader
        title="Utilizadores e papéis"
        description="RBAC aplicado no servidor. MFA obrigatório para papéis internos."
        actions={
          <Select
            aria-label="Filtro"
            value={internal}
            onChange={(e) => setInternal(e.target.value)}
            className="w-48"
          >
            <option value="1">Equipa interna</option>
            <option value="0">Todos</option>
          </Select>
        }
      />
      <Card>
        {loading ? (
          <LoadingBlock />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : (
          <Table head={['Nome', 'E-mail', 'Papéis', 'MFA', 'Estado', 'Último acesso', '']}>
            {data!.map((u) => (
              <tr key={u.id}>
                <Td>{u.name}</Td>
                <Td>{u.email}</Td>
                <Td>
                  {u.roles.map((r: string) => (
                    <Badge key={r} tone="indigo" className="mr-1">
                      {ROLES[r]}
                    </Badge>
                  ))}
                </Td>
                <Td>{u.mfaEnabled ? <Badge tone="green">Sim</Badge> : <Badge>Não</Badge>}</Td>
                <Td>
                  <Badge tone={u.status === 'ACTIVE' ? 'green' : 'red'}>{u.status}</Badge>
                </Td>
                <Td>{formatDateTime(u.lastLoginAt)}</Td>
                <Td className="space-x-1">
                  <Button size="sm" variant="ghost" onClick={() => setEdit({ ...u })}>
                    Papéis
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      act(
                        () =>
                          api.post(`/admin/users/${u.id}/status`, {
                            status: u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                          }),
                        'Estado alterado.',
                      )
                    }
                  >
                    {u.status === 'ACTIVE' ? 'Suspender' : 'Reactivar'}
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={`Papéis de ${edit?.name ?? ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEdit(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                act(
                  () => api.post(`/admin/users/${edit.id}/roles`, { roles: edit.roles }),
                  'Papéis actualizados (MFA será pedido de novo).',
                )
              }
            >
              Guardar
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          {Object.entries(ROLES).map(([k, v]) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={edit?.roles.includes(k) ?? false}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    roles: e.target.checked ? [...edit.roles, k] : edit.roles.filter((r: string) => r !== k),
                  })
                }
              />{' '}
              {v}
            </label>
          ))}
        </div>
      </Modal>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
