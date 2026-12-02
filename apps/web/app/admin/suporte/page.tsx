'use client';
import { Card, ErrorState, LoadingBlock, PageHeader, Select, Table, Td } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export default function AdminSuporte() {
  const { data, error, loading, reload } = useApi<any[]>('/admin/support/tickets');
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title="Pedidos de suporte" />
      <Card>
        <Table head={['Data', 'Organização', 'Assunto', 'Mensagem', 'Estado']}>
          {data!.map((t) => (
            <tr key={t.id}>
              <Td>{formatDateTime(t.createdAt)}</Td>
              <Td>{t.organizationId.slice(-8)}</Td>
              <Td className="font-medium">{t.subject}</Td>
              <Td className="max-w-[320px] truncate" title={t.body}>
                {t.body}
              </Td>
              <Td>
                <Select
                  aria-label="Estado"
                  value={t.status}
                  onChange={async (e) => {
                    await api.post(`/admin/support/tickets/${t.id}/status`, { status: e.target.value });
                    reload();
                  }}
                  className="w-40"
                >
                  {['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </Select>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
