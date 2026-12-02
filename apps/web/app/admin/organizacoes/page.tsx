'use client';
import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  LoadingBlock,
  PageHeader,
  Table,
  Td,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDate, formatKz } from '@/lib/utils';

export default function Orgs() {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const { data, error, loading, reload } = useApi<any[]>(
    `/admin/organizations${term ? `?q=${encodeURIComponent(term)}` : ''}`,
  );
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const act = async (id: string, body: any) => {
    const reason = window.prompt('Motivo (auditado):');
    if (!reason) return;
    try {
      await api.post(`/admin/organizations/${id}/status`, { ...body, reason });
      setToast({ m: 'Actualizado.', t: 'success' });
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    }
  };
  return (
    <>
      <PageHeader
        title="Negócios"
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setTerm(q);
            }}
            className="flex gap-2"
          >
            <Input
              aria-label="Pesquisar"
              placeholder="Pesquisar"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Button type="submit" variant="secondary">
              Pesquisar
            </Button>
          </form>
        }
      />
      <Card>
        {loading ? (
          <LoadingBlock />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : (
          <Table
            head={[
              'Negócio',
              'Tipo',
              'Província',
              'Verificação',
              'Estado',
              'Saldo / reservado',
              'Campanhas',
              '',
            ]}
          >
            {data!.map((o) => (
              <tr key={o.id}>
                <Td className="font-medium">
                  {o.name}
                  <span className="block text-[11px] text-slate-400">desde {formatDate(o.createdAt)}</span>
                </Td>
                <Td>
                  {o.businessType ?? '—'} {o.needsReview && <Badge tone="amber">Rever tipo</Badge>}
                </Td>
                <Td>{o.province ?? '—'}</Td>
                <Td>
                  <Badge tone={o.verificationStatus === 'VERIFIED' ? 'green' : 'gray'}>
                    {o.verificationStatus}
                  </Badge>
                </Td>
                <Td>
                  <Badge tone={o.status === 'ACTIVE' ? 'green' : 'red'}>{o.status}</Badge>
                </Td>
                <Td>
                  {formatKz(o.availableMinor)} / {formatKz(o.reservedMinor)}
                </Td>
                <Td>{o.campaigns}</Td>
                <Td className="space-x-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => act(o.id, { verificationStatus: 'VERIFIED' })}
                  >
                    Verificar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => act(o.id, { status: o.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}
                  >
                    {o.status === 'ACTIVE' ? 'Suspender' : 'Reactivar'}
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
