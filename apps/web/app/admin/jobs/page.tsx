'use client';
import Link from 'next/link';
import { Badge, Card, CardHeader, ErrorState, LoadingBlock, PageHeader, Table, Td } from '@/components/ui';
import { useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export default function Jobs() {
  const { data, error, loading, reload } = useApi<any>('/admin/jobs');
  const notes = useApi<any[]>('/admin/notifications');
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader
        title="Filas e intervenções"
        description="Nenhuma falha é silenciosa: tudo o que precisa de acção aparece aqui."
      />
      <Card className="mb-6">
        <CardHeader title="Publicação" />
        <Table head={['Campanha', 'Estado', 'Passo', 'Tentativas', 'Próxima execução', 'Erro']}>
          {data.publication.map((j: any) => (
            <tr key={j.id}>
              <Td>
                <Link className="text-brand-600 hover:underline" href={`/admin/campanhas/${j.campaignId}`}>
                  {j.campaignId.slice(-8)}
                </Link>
              </Td>
              <Td>
                <Badge
                  tone={
                    j.status === 'SUCCEEDED' ? 'green' : j.status === 'NEEDS_INTERVENTION' ? 'red' : 'amber'
                  }
                >
                  {j.status}
                </Badge>
              </Td>
              <Td>{j.step ?? '—'}</Td>
              <Td>{j.attempts}</Td>
              <Td>{formatDateTime(j.nextRunAt)}</Td>
              <Td className="max-w-[320px] truncate" title={j.lastError}>
                {j.lastError ?? '—'}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Outbox por entregar" />
          <Table head={['Tópico', 'Estado', 'Tentativas', 'Erro']}>
            {data.outbox.map((o: any) => (
              <tr key={o.id}>
                <Td>{o.topic}</Td>
                <Td>{o.status}</Td>
                <Td>{o.attempts}</Td>
                <Td className="max-w-[200px] truncate">{o.lastError ?? '—'}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card>
          <CardHeader title="Alertas para a equipa" />
          <ul className="divide-y text-sm">
            {(notes.data ?? []).slice(0, 30).map((n) => (
              <li key={n.id} className="px-5 py-2">
                <p className="font-medium">{n.title}</p>
                <p className="text-slate-600">{n.body}</p>
                <p className="text-xs text-slate-400">
                  {formatDateTime(n.createdAt)}{' '}
                  {n.link && (
                    <Link href={n.link} className="ml-2 text-brand-600">
                      Abrir
                    </Link>
                  )}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
