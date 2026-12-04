'use client';
import { useState } from 'react';
import { Building2, CheckCircle2, Plus, User } from 'lucide-react';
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
  Table,
  Td,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { useSession } from '@/lib/session';
import { formatDate } from '@/lib/utils';

const ROLE: Record<string, string> = {
  OWNER: 'Proprietário',
  ADMIN: 'Administrador',
  COLLABORATOR: 'Colaborador',
};

/**
 * Gestão de empresas (decisão D1): o mesmo login gere várias organizações independentes. Cada empresa tem carteira,
 * campanhas, contas vinculadas, criativos, equipa e relatórios próprios e isolados.
 */
export default function Empresas() {
  const { orgId, switchOrg } = useSession();
  const { data, error, loading, reload } = useApi<any[]>('/organizations');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ t: 'success' | 'error'; m: string } | null>(null);
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2)
      return setMsg({ t: 'error', m: 'Indique o nome da empresa (mínimo 2 caracteres).' });
    setBusy(true);
    setMsg(null);
    try {
      await api.post('/organizations', { name: name.trim() });
      setName('');
      setMsg({ t: 'success', m: 'Empresa criada. Pode activá-la na lista.' });
      reload();
    } catch (err) {
      setMsg({ t: 'error', m: err instanceof ApiError ? err.message : 'Erro inesperado' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader
        title="Empresas"
        description="Gira várias empresas com o mesmo login. Os dados de cada empresa ficam totalmente separados."
      />
      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader
            title="As suas empresas"
            description={`${data!.length} empresa(s) associada(s) à sua conta.`}
          />
          <Table head={['Empresa', 'Tipo', 'O seu papel', 'Criada', '']}>
            {data!.map((o) => (
              <tr key={o.id}>
                <Td className="font-medium text-ink-900">
                  <span className="flex items-center gap-2">
                    {o.accountType === 'INDIVIDUAL' ? (
                      <User className="h-4 w-4 text-primary-600" aria-hidden />
                    ) : (
                      <Building2 className="h-4 w-4 text-primary-600" aria-hidden />
                    )}
                    {o.name}
                  </span>
                </Td>
                <Td>{o.accountType === 'INDIVIDUAL' ? 'Individual' : 'Empresa'}</Td>
                <Td>{ROLE[o.role] ?? o.role}</Td>
                <Td>{formatDate(o.createdAt)}</Td>
                <Td className="text-right">
                  {o.id === orgId ? (
                    <Badge tone="indigo">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Activa
                    </Badge>
                  ) : o.status !== 'ACTIVE' ? (
                    <Badge tone="amber">Suspensa</Badge>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => switchOrg(o.id)}>
                      Activar
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card>
          <CardHeader title="Nova empresa" />
          <CardBody>
            <form onSubmit={create} className="space-y-4" noValidate>
              {msg && <Alert tone={msg.t}>{msg.m}</Alert>}
              <Field label="Nome da empresa" htmlFor="newOrg" required>
                <Input id="newOrg" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} />
              </Field>
              <Button type="submit" loading={busy} className="w-full">
                <Plus className="h-4 w-4" /> Criar empresa
              </Button>
              <p className="text-xs text-ink-500">
                A nova empresa começa com carteira a zero, sem campanhas nem contas vinculadas. Será a
                proprietária.
              </p>
            </form>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
