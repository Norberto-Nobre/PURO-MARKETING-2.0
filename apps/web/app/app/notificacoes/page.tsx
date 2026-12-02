'use client';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import { Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { formatDateTime, cn } from '@/lib/utils';

export default function Notificacoes() {
  const { data, error, loading, reload } = useApi<any>('/notifications');
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader
        title="Notificações"
        actions={
          data.unread > 0 && (
            <Button
              variant="secondary"
              onClick={async () => {
                await api.post('/notifications/read-all');
                reload();
              }}
            >
              Marcar todas como lidas
            </Button>
          )
        }
      />
      <Card>
        {!data.items.length ? (
          <EmptyState icon={Bell} title="Sem notificações" />
        ) : (
          <ul className="divide-y">
            {data.items.map((n: any) => (
              <li key={n.id} className={cn('px-5 py-4', !n.readAt && 'bg-brand-50/40')}>
                <p className="text-sm font-medium text-slate-900">{n.title}</p>
                <p className="text-sm text-slate-600">{n.body}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {formatDateTime(n.createdAt)}{' '}
                  {n.link && (
                    <Link href={n.link} className="ml-2 text-brand-600 hover:underline">
                      Abrir
                    </Link>
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
