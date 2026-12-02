'use client';
import { useState } from 'react';
import {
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
import { formatDate } from '@/lib/utils';

const ROLE: Record<string, string> = {
  OWNER: 'Proprietário',
  ADMIN: 'Administrador',
  COLLABORATOR: 'Colaborador',
};
export default function Equipa() {
  const { data, error, loading, reload } = useApi<any>('/memberships');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('COLLABORATOR');
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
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
  return (
    <>
      <PageHeader
        title="Equipa"
        description="Permissões por organização: proprietário, administrador e colaborador."
      />
      <Card className="mb-6">
        <CardHeader title="Convidar membro" />
        <CardBody>
          <form
            className="grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              act(() => api.post('/memberships/invite', { email, role }), 'Convite enviado.');
              setEmail('');
            }}
          >
            <Field label="E-mail" htmlFor="inv">
              <Input
                id="inv"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Papel" htmlFor="role">
              <Select id="role" value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="ADMIN">Administrador</option>
                <option value="COLLABORATOR">Colaborador</option>
              </Select>
            </Field>
            <Button type="submit">Convidar</Button>
          </form>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Membros" />
        <Table head={['Nome', 'E-mail', 'Papel', 'Estado', '']}>
          {data.members.map((m: any) => (
            <tr key={m.id}>
              <Td>{m.name}</Td>
              <Td>{m.email}</Td>
              <Td>{ROLE[m.role]}</Td>
              <Td>
                <Badge tone={m.status === 'ACTIVE' ? 'green' : 'gray'}>
                  {m.status === 'ACTIVE' ? 'Activo' : 'Suspenso'}
                </Badge>
              </Td>
              <Td>
                {m.role !== 'OWNER' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => act(() => api.post(`/memberships/${m.id}/suspend`), 'Estado alterado.')}
                  >
                    {m.status === 'ACTIVE' ? 'Suspender' : 'Reactivar'}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
          {data.invitations.map((i: any) => (
            <tr key={i.id}>
              <Td className="text-slate-400">—</Td>
              <Td>{i.email}</Td>
              <Td>{ROLE[i.role]}</Td>
              <Td>
                <Badge tone="amber">Convite até {formatDate(i.expiresAt)}</Badge>
              </Td>
              <Td>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => act(() => api.del(`/memberships/invitations/${i.id}`), 'Convite revogado.')}
                >
                  Revogar
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
