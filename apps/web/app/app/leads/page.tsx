'use client';
import { MessagesSquare } from 'lucide-react';
import { Alert, Card, CardHeader, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui';
import { useApi } from '@/lib/api';

export default function Leads() {
  const { data, error, loading, reload } = useApi<any>('/leads');
  return (
    <>
      <PageHeader
        title="Centro de leads e mensagens"
        description="Leads de formulários autorizados e conversas, apenas onde a API oficial e o consentimento o permitem."
      />
      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : (
        <>
          {!data.available && (
            <Alert tone="info" className="mb-4" title="Ainda não activo">
              {data.reason}
            </Alert>
          )}
          <Alert tone="info" className="mb-6">
            Anúncios com destino WhatsApp abrem conversas directamente no seu WhatsApp Business. A caixa de
            entrada integrada requer a WhatsApp Cloud API, opt-in e aprovações adicionais. Os pedidos de
            suporte à Puro Marketing estão em &quot;Suporte&quot;.
          </Alert>
          <Card>
            <CardHeader title="Leads recebidos" />
            <EmptyState
              icon={MessagesSquare}
              title="Sem leads"
              description="Quando a recolha estiver activa, os leads aparecem aqui."
            />
          </Card>
        </>
      )}
    </>
  );
}
