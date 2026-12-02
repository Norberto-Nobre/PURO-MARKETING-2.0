'use client';
import Link from 'next/link';
import {
  AlertTriangle,
  Building2,
  ClipboardCheck,
  Landmark,
  Megaphone,
  PiggyBank,
  Wallet,
} from 'lucide-react';
import { Alert, ErrorState, LoadingBlock, PageHeader, Stat } from '@/components/ui';
import { useApi } from '@/lib/api';
import { formatKz } from '@/lib/utils';

export default function AdminHome() {
  const { data, error, loading, reload } = useApi<any>('/admin/dashboard');
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title="Indicadores executivos" />
      {(data.killSwitch.GLOBAL || data.killSwitch.META) && (
        <Alert tone="warning" className="mb-4">
          Interruptor de publicações activo — novas publicações bloqueadas.
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Empresas" value={data.organizations} icon={Building2} />
        <Stat
          label="A aguardar aprovação"
          value={
            <Link href="/admin/campanhas?status=AGUARDANDO_APROVACAO" className="hover:underline">
              {data.pendingApproval}
            </Link>
          }
          icon={ClipboardCheck}
          tone="amber"
        />
        <Stat label="Campanhas activas" value={data.active} icon={Megaphone} tone="green" />
        <Stat
          label="Intervenções / erros"
          value={`${data.interventions} / ${data.publicationErrors}`}
          icon={AlertTriangle}
          tone="amber"
        />
        <Stat
          label="Receita PM2.0 (taxas)"
          value={formatKz(data.revenueFeeMinor)}
          icon={Wallet}
          tone="green"
        />
        <Stat
          label="Mídia consumida (ledger)"
          value={formatKz(data.mediaConsumedMinor)}
          icon={Landmark}
          tone="blue"
        />
        <Stat label="Reservas activas" value={formatKz(data.reservedMinor)} icon={PiggyBank} />
        <Stat
          label="Gasto externo real reportado"
          value={formatKz(data.externalSpendRealMinor)}
          hint={`${data.pendingPayments} pagamento(s) pendente(s)/divergente(s)`}
          icon={Wallet}
          tone="blue"
        />
      </div>
    </>
  );
}
