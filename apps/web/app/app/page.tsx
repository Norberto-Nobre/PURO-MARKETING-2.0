'use client';
import Link from 'next/link';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Eye, Megaphone, MessageCircle, MousePointerClick, PiggyBank, Wallet } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  Stat,
  StatusBadge,
} from '@/components/ui';
import { useApi } from '@/lib/api';
import { SetupChecklist } from '@/components/onboarding';
import { formatDate, formatKz, formatNumber } from '@/lib/utils';

export default function Dashboard() {
  const wallet = useApi<any>('/wallet');
  const campaigns = useApi<any[]>('/campaigns');
  const report = useApi<any>('/reports/summary');
  const profile = useApi<any>('/business-profile');
  if (wallet.loading || campaigns.loading) return <LoadingBlock />;
  if (wallet.error) return <ErrorState error={wallet.error} onRetry={wallet.reload} />;
  const list = campaigns.data ?? [];
  const active = list.filter((c) => c.status === 'ACTIVA').length;
  const pending = list.filter((c) =>
    ['AGUARDANDO_PAGAMENTO', 'AGUARDANDO_APROVACAO', 'ALTERACOES_SOLICITADAS'].includes(c.status),
  ).length;
  const meta = report.data?.providers?.find((p: any) => p.provider === 'META');
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Resumo da sua publicidade."
        actions={
          <Link href="/app/campanhas/nova">
            <Button>Criar campanha</Button>
          </Link>
        }
      />
      {profile.data && !profile.data.profile && (
        <Alert tone="warning" className="mb-4" title="Complete o perfil do negócio">
          É o primeiro passo para criar campanhas.{' '}
          <Link href="/app/perfil" className="underline">
            Completar agora
          </Link>
        </Alert>
      )}
      {report.data?.mock && (
        <Alert tone="info" className="mb-4">
          Métricas de demonstração (modo mock): não representam resultados reais.
        </Alert>
      )}
      <SetupChecklist />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Saldo disponível" value={formatKz(wallet.data.availableMinor)} icon={Wallet} />
        <Stat
          label="Saldo reservado"
          value={formatKz(wallet.data.reservedMinor)}
          hint="Em campanhas a aguardar ou activas"
          icon={PiggyBank}
          tone="amber"
        />
        <Stat
          label="Campanhas activas"
          value={active}
          hint={`${pending} pendente(s)`}
          icon={Megaphone}
          tone="green"
        />
        <Stat
          label="Investimento reportado"
          value={meta ? formatKz(meta.spendMinor) : '—'}
          hint={meta ? `Meta · ${meta.currency}` : 'Sem dados sincronizados'}
          icon={Wallet}
          tone="blue"
        />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="Impressões (Meta)" value={meta ? formatNumber(meta.impressions) : '—'} icon={Eye} />
        <Stat
          label="Cliques (Meta)"
          value={meta ? formatNumber(meta.clicks) : '—'}
          icon={MousePointerClick}
        />
        <Stat
          label="Conversas iniciadas (Meta)"
          value={meta ? formatNumber(meta.conversations) : '—'}
          icon={MessageCircle}
        />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader
            title="Evolução do investimento"
            description={
              report.data?.lastSyncAt
                ? `Última sincronização: ${formatDate(report.data.lastSyncAt)}`
                : 'Ainda sem sincronizações'
            }
          />
          <CardBody>
            {report.data?.daily?.length ? (
              <div className="h-64" role="img" aria-label="Gráfico do investimento diário">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={report.data.daily.map((r: any) => ({ ...r, kz: r.spendMinor / 100 }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tickFormatter={(v) => v.slice(5)} fontSize={12} />
                    <YAxis fontSize={12} width={70} />
                    <Tooltip formatter={(v: any) => formatKz(Number(v) * 100)} />
                    <Area type="monotone" dataKey="kz" name="Gasto" stroke="#4338ca" fill="#c7d2fe" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="Sem métricas ainda"
                description="As métricas aparecem depois de a campanha ser veiculada e sincronizada com a plataforma."
              />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Campanhas recentes"
            action={
              <Link href="/app/campanhas" className="text-sm text-brand-600 hover:underline">
                Ver todas
              </Link>
            }
          />
          <ul className="divide-y">
            {list.slice(0, 5).map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <Link
                  href={`/app/campanhas/${c.id}`}
                  className="min-w-0 truncate text-sm font-medium text-slate-800 hover:underline"
                >
                  {c.name}
                </Link>
                <StatusBadge status={c.status} />
              </li>
            ))}
            {!list.length && (
              <EmptyState
                icon={Megaphone}
                title="Ainda não tem campanhas"
                action={
                  <Link href="/app/campanhas/nova">
                    <Button size="sm">Criar a primeira</Button>
                  </Link>
                }
              />
            )}
          </ul>
        </Card>
      </div>
      <p className="mt-6 text-xs text-slate-500">
        ROAS não é apresentado porque não existem receitas/conversões mensuráveis configuradas.{' '}
        <Badge tone="gray">Métricas por plataforma</Badge>
      </p>
    </>
  );
}
