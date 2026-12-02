'use client';
import { useState } from 'react';
import { Card, ErrorState, Input, LoadingBlock, PageHeader, Table, Td, Button } from '@/components/ui';
import { useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export default function Auditoria() {
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const { data, error, loading, reload } = useApi<any[]>(
    `/admin/audit${action ? `?action=${encodeURIComponent(action)}` : ''}`,
  );
  return (
    <>
      <PageHeader
        title="Auditoria"
        description="Registo imutável (alterações e eliminações bloqueadas na base de dados)."
        actions={
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setAction(q);
            }}
          >
            <Input
              aria-label="Acção"
              placeholder="ex.: campaign."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Button type="submit" variant="secondary">
              Filtrar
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
          <Table head={['Data', 'Actor', 'Acção', 'Alvo', 'Organização', 'Dados']}>
            {data!.map((a) => (
              <tr key={a.id}>
                <Td>{formatDateTime(a.createdAt)}</Td>
                <Td>
                  {a.actorType} {a.actorUserId?.slice(-6) ?? ''}
                </Td>
                <Td className="font-mono text-xs">{a.action}</Td>
                <Td>{a.targetType ? `${a.targetType}:${a.targetId?.slice(-8)}` : '—'}</Td>
                <Td>{a.organizationId?.slice(-8) ?? '—'}</Td>
                <Td className="max-w-[320px] truncate font-mono text-[11px]" title={JSON.stringify(a.data)}>
                  {a.data ? JSON.stringify(a.data) : ''}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
