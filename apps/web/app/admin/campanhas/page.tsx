'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  Select,
  StatusBadge,
  Table,
  Td,
} from '@/components/ui';
import { useApi } from '@/lib/api';
import { STATUS_LABEL } from '@/lib/labels';
import { formatDateTime, formatKz } from '@/lib/utils';

function Inner() {
  const sp = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? 'AGUARDANDO_APROVACAO');
  const { data, error, loading, reload } = useApi<any[]>(
    `/admin/campaigns${status ? `?status=${status}` : ''}`,
  );
  return (
    <>
      <PageHeader
        title="Fila de campanhas"
        actions={
          <Select
            aria-label="Estado"
            className="w-72"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Todas</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        }
      />
      <Card>
        {loading ? (
          <LoadingBlock />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : (
          <Table
            head={['Campanha', 'Negócio', 'Estado', 'Total', 'Enviada', '']}
            empty={<EmptyState title="Fila vazia" />}
          >
            {data!.map((c) => (
              <tr key={c.id}>
                <Td className="font-medium">
                  {c.name} {c.specialReview && <Badge tone="amber">Revisão especial</Badge>}
                </Td>
                <Td>{c.organization}</Td>
                <Td>
                  <StatusBadge status={c.status} />
                </Td>
                <Td>{formatKz(c.totalMinor)}</Td>
                <Td>{formatDateTime(c.submittedAt)}</Td>
                <Td>
                  <Link className="text-brand-600 hover:underline" href={`/admin/campanhas/${c.id}`}>
                    Avaliar
                  </Link>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
export default function AdminCampanhas() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
