'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  CreditCard,
  Eye,
  Image as ImageIcon,
  Megaphone,
  MousePointerClick,
  Plus,
  Sparkles,
  Video,
  Wallet,
} from 'lucide-react';
import { Alert, EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/ui';
import { useApi } from '@/lib/api';
import { SetupChecklist } from '@/components/onboarding';
import {
  cn,
  formatDate,
  formatDateTime,
  formatKz,
  formatMoney,
  formatNumber,
  luandaIsoDate,
} from '@/lib/utils';

const METHOD_LABEL: Record<string, string> = {
  GPO: 'Multicaixa Express',
  REF: 'Referência',
  UMM: 'Unitel Money',
};
const WEEKDAY = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const PROVIDER_LABEL: Record<string, string> = { META: 'Meta', TIKTOK: 'TikTok', GOOGLE: 'Google' };

type Daily = {
  date: string;
  spendMinor: number;
  impressions: number;
  clicks: number;
  conversations: number;
  leads: number;
};

/** Variação real entre dois períodos; sem dados no período anterior não há percentagem. */
function Variation({ cur, prev }: { cur: number; prev: number }) {
  if (!prev) return null;
  const pct = Math.round(((cur - prev) / prev) * 100);
  const up = pct >= 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full px-2.5 py-1 text-[0.8rem] font-bold',
        up ? 'bg-secondary-100 text-secondary-900' : 'bg-accent-100 text-accent-900',
      )}
      title="Comparado com os 7 dias anteriores"
    >
      {up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
      {up ? '+' : ''}
      {pct}%
    </span>
  );
}

function KpiCard({
  icon: Icon,
  tone,
  label,
  value,
  corner,
  foot,
  testId,
}: {
  icon: React.ComponentType<{ className?: string }>;
  tone: 'primary' | 'secondary' | 'accent';
  label: string;
  value: React.ReactNode;
  corner?: React.ReactNode;
  foot?: React.ReactNode;
  testId?: string;
}) {
  const t = {
    primary: 'bg-primary-50 text-primary-600',
    secondary: 'bg-secondary-50 text-secondary-700',
    accent: 'bg-accent-50 text-accent-800',
  }[tone];
  return (
    <section
      className="flex min-w-0 flex-col rounded-2.5xl border border-ink-100 bg-white p-6 shadow-card"
      data-testid={testId}
      aria-label={label}
    >
      <div className="flex items-start justify-between gap-3">
        <span className={cn('flex h-14 w-14 items-center justify-center rounded-2xl', t)}>
          <Icon className="h-6 w-6" />
        </span>
        {corner}
      </div>
      <p className="mt-7 text-[0.85rem] font-bold uppercase tracking-[0.06em] text-ink-500">{label}</p>
      <p className="mt-1.5 truncate text-[2.15rem] font-extrabold leading-tight tracking-tight text-ink-900">
        {value}
      </p>
      {foot && <div className="mt-1 text-xs text-ink-500">{foot}</div>}
    </section>
  );
}

export default function Dashboard() {
  const [range, setRange] = useState<7 | 14 | 30>(7);
  const today = luandaIsoDate(0);
  const wallet = useApi<any>('/wallet');
  const campaigns = useApi<any[]>('/campaigns');
  const profile = useApi<any>('/business-profile');
  const notif = useApi<{ unread: number; items: any[] }>('/notifications');
  // Período actual + período anterior (para variações reais), numa única consulta.
  const report = useApi<any>(`/reports/summary?from=${luandaIsoDate(-(range * 2 - 1))}&to=${today}`);

  const series = useMemo(() => {
    const byDate = new Map<string, Daily>((report.data?.daily ?? []).map((d: Daily) => [d.date, d]));
    const days: (Daily & { label: string; interactions: number })[] = [];
    for (let i = range * 2 - 1; i >= 0; i--) {
      const date = luandaIsoDate(-i);
      const d = byDate.get(date) ?? {
        date,
        spendMinor: 0,
        impressions: 0,
        clicks: 0,
        conversations: 0,
        leads: 0,
      };
      const wd = new Date(date + 'T12:00:00Z').getUTCDay();
      days.push({
        ...d,
        interactions: d.clicks + d.conversations + d.leads,
        label: range === 7 ? WEEKDAY[wd]! : date.slice(8, 10) + '/' + date.slice(5, 7),
      });
    }
    const prev = days.slice(0, range);
    const cur = days.slice(range);
    const sum = (a: typeof days, k: 'impressions' | 'interactions' | 'spendMinor') =>
      a.reduce((s, d) => s + d[k], 0);
    return {
      cur,
      impressions: { cur: sum(cur, 'impressions'), prev: sum(prev, 'impressions') },
      interactions: { cur: sum(cur, 'interactions'), prev: sum(prev, 'interactions') },
      hasData: cur.some((d) => d.impressions || d.spendMinor || d.interactions),
    };
  }, [report.data, range]);

  if (wallet.loading || campaigns.loading)
    return (
      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[13.5rem] rounded-2.5xl" />
        ))}
      </div>
    );
  if (wallet.error) return <ErrorState error={wallet.error} onRetry={wallet.reload} />;
  const list = campaigns.data ?? [];
  const active = list.filter((c) => c.status === 'ACTIVA').length;
  const currencies: string[] = [
    ...new Set<string>((report.data?.providers ?? []).map((p: any) => p.currency)),
  ];
  const spendCurrency = currencies.length === 1 ? currencies[0]! : null;
  const methods: string[] = wallet.data.paymentMethods ?? [];

  return (
    <>
      <h1 className="sr-only">Dashboard</h1>
      {profile.data && !profile.data.profile && (
        <Alert tone="warning" className="mb-5" title="Complete o perfil do negócio">
          É o primeiro passo para criar campanhas.{' '}
          <Link href="/app/perfil" className="font-semibold underline">
            Completar agora
          </Link>
        </Alert>
      )}
      {report.data?.mock && (
        <Alert tone="info" className="mb-5">
          Métricas de demonstração (modo simulado): não representam resultados reais.
        </Alert>
      )}
      <SetupChecklist />

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          testId="kpi-active"
          icon={Megaphone}
          tone="primary"
          label="Campanhas activas"
          value={formatNumber(active)}
          foot={`${list.length} campanha(s) no total`}
        />
        <KpiCard
          testId="kpi-views"
          icon={Eye}
          tone="secondary"
          label="Visualizações"
          value={series.hasData || series.impressions.cur ? formatNumber(series.impressions.cur) : '—'}
          corner={<Variation cur={series.impressions.cur} prev={series.impressions.prev} />}
          foot={series.impressions.cur || series.impressions.prev ? `Últimos ${range} dias` : 'Sem dados'}
        />
        <KpiCard
          testId="kpi-interactions"
          icon={MousePointerClick}
          tone="accent"
          label="Interacções"
          value={series.hasData || series.interactions.cur ? formatNumber(series.interactions.cur) : '—'}
          corner={<Variation cur={series.interactions.cur} prev={series.interactions.prev} />}
          foot={
            series.interactions.cur || series.interactions.prev
              ? `Cliques, conversas e leads · ${range} dias`
              : 'Sem dados'
          }
        />
        <KpiCard
          testId="kpi-wallet"
          icon={Wallet}
          tone="secondary"
          label="Saldo da carteira"
          value={formatKz(wallet.data.availableMinor, true)}
          corner={
            <Link
              href="/app/carteira?carregar=1"
              className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-3.5 py-1.5 text-[0.85rem] font-semibold text-primary-600 hover:bg-primary-100"
            >
              <Plus className="h-4 w-4" /> Carregar
            </Link>
          }
          foot={
            <span className="space-y-0.5">
              <span className="block font-semibold text-secondary-800">
                {methods.length
                  ? methods.map((m) => METHOD_LABEL[m] ?? m).join(' · ')
                  : 'Pagamentos indisponíveis'}
              </span>
              <span className="block">
                Reservado {formatKz(wallet.data.reservedMinor)} · Consumido{' '}
                {formatKz(wallet.data.consumedMinor ?? 0)} · Liquidado{' '}
                {formatKz(wallet.data.settledMinor ?? 0)}
              </span>
            </span>
          }
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,2.05fr)_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col rounded-2.5xl border border-ink-100 bg-white p-6 shadow-card sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[1.35rem] font-bold tracking-tight text-ink-900">Desempenho Semanal</h2>
              <p className="mt-1 text-[0.95rem] text-ink-500">
                Gasto reportado pela plataforma vs interacções
                {report.data?.lastSyncAt ? ` · sincronizado ${formatDateTime(report.data.lastSyncAt)}` : ''}
              </p>
            </div>
            <label className="sr-only" htmlFor="range">
              Período
            </label>
            <select
              id="range"
              value={range}
              onChange={(e) => setRange(Number(e.target.value) as 7 | 14 | 30)}
              className="h-10 rounded-xl border border-ink-100 bg-ink-50 px-3 text-[0.95rem] font-medium text-ink-800 focus:outline-none focus:ring-4 focus:ring-primary-100"
            >
              <option value={7}>Últimos 7 dias</option>
              <option value={14}>Últimos 14 dias</option>
              <option value={30}>Últimos 30 dias</option>
            </select>
          </div>
          {report.loading ? (
            <Skeleton className="mt-6 h-72" />
          ) : report.error ? (
            <ErrorState error={report.error} onRetry={report.reload} />
          ) : series.hasData ? (
            <>
              <div
                className="mt-6 h-72 flex-1 xl:min-h-[18rem]"
                role="img"
                aria-label={`Gráfico dos últimos ${range} dias`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={series.cur} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--pm-border)" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      fontSize={13}
                      tick={{ fill: 'var(--pm-dark)', opacity: 0.55 }}
                    />
                    <YAxis
                      yAxisId="spend"
                      tickLine={false}
                      axisLine={false}
                      fontSize={12}
                      width={64}
                      tick={{ fill: 'var(--pm-dark)', opacity: 0.55 }}
                      tickFormatter={(v) => formatNumber(Math.round(Number(v) / 100))}
                    />
                    <YAxis yAxisId="int" orientation="right" hide />
                    <Tooltip
                      formatter={(v: any, name: any) =>
                        name === 'Interacções'
                          ? formatNumber(Number(v))
                          : formatMoney(Number(v), spendCurrency ?? 'USD')
                      }
                      labelFormatter={(_, p: any) => formatDate(p?.[0]?.payload?.date)}
                    />
                    <Bar
                      yAxisId="spend"
                      dataKey="spendMinor"
                      name={`Gasto (${spendCurrency ?? 'moeda da plataforma'})`}
                      fill="var(--pm-primary)"
                      fillOpacity={0.12}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={52}
                    />
                    <Line
                      yAxisId="int"
                      type="monotone"
                      dataKey="interactions"
                      name="Interacções"
                      stroke="var(--pm-primary)"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: 'var(--pm-primary)' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-x-8 gap-y-2 border-t border-ink-100 pt-4 text-[0.95rem] text-ink-700">
                <span className="flex items-center gap-2">
                  <span className="h-3.5 w-3.5 rounded bg-primary-100" /> Gasto (
                  {spendCurrency ?? 'moeda da plataforma'})
                </span>
                <span className="flex items-center gap-2">
                  <span className="h-0.5 w-6 bg-primary-600" /> Interacções
                </span>
                <span className="text-ink-400" title="Sem conversões/receitas mensuráveis configuradas">
                  Retorno (Kz): indisponível
                </span>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <EmptyState
                title="Sem métricas neste período"
                description="O gráfico mostra o gasto e as interacções reportados pela plataforma depois de uma campanha ser veiculada. O retorno financeiro só aparece com conversões mensuráveis configuradas."
              />
            </div>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <section
            className="rounded-2.5xl bg-primary-600 p-7 text-white shadow-soft"
            aria-labelledby="ia-title"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/15">
              <Sparkles className="h-6 w-6 text-white" />
            </span>
            <h2 id="ia-title" className="mt-6 text-[1.55rem] font-bold tracking-tight">
              Gerador de Criativos IA
            </h2>
            <p className="mt-2 text-[0.98rem] leading-relaxed text-white/85">
              Crie anúncios profissionais em segundos usando a nossa inteligência artificial.
            </p>
            <div className="mt-6 space-y-3">
              <Link
                href="/app/criativos-ia?tipo=imagem"
                className="flex h-14 items-center justify-center gap-2 rounded-xl bg-white text-[1.02rem] font-bold text-primary-600 hover:bg-primary-50"
              >
                <ImageIcon className="h-5 w-5" /> Gerar Nova Imagem
              </Link>
              <Link
                href="/app/criativos-ia?tipo=video"
                className="flex h-14 items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/10 text-[1.02rem] font-bold text-white hover:bg-white/20"
              >
                <Video className="h-5 w-5" /> Gerar Vídeo Curto
              </Link>
            </div>
            <p className="mt-4 text-xs text-white/75">
              Fornecedor de IA ainda não configurado: a geração não está activa nesta instalação.
            </p>
          </section>

          <section
            className="rounded-2.5xl border border-ink-100 bg-white p-6 shadow-card"
            aria-labelledby="msg-title"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="msg-title" className="text-[1.25rem] font-bold text-ink-900">
                Mensagens
              </h2>
              {!!notif.data?.unread && (
                <span className="rounded-full bg-accent-600 px-3 py-1 text-xs font-bold text-ink-900">
                  {notif.data.unread} {notif.data.unread === 1 ? 'Nova' : 'Novas'}
                </span>
              )}
            </div>
            {notif.data?.items?.length ? (
              <ul className="mt-4 divide-y divide-ink-100">
                {notif.data.items.slice(0, 3).map((n) => (
                  <li key={n.id} className="flex gap-3 py-3">
                    <span
                      className={cn(
                        'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                        n.readAt ? 'bg-ink-50 text-ink-400' : 'bg-primary-50 text-primary-600',
                      )}
                    >
                      <Bell className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink-900">{n.title}</p>
                      <p className="line-clamp-2 text-xs text-ink-500">{n.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-ink-500">
                Sem mensagens. As conversas dos anúncios ficam no WhatsApp/Messenger do seu negócio; aqui
                aparecem os avisos da plataforma.
              </p>
            )}
            <Link
              href="/app/notificacoes"
              className="mt-3 inline-block text-sm font-semibold text-primary-600 hover:underline"
            >
              Ver todas
            </Link>
          </section>

          <section
            className="rounded-2.5xl border border-ink-100 bg-white p-6 shadow-card"
            aria-labelledby="plan-title"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-50 text-ink-500">
                <CreditCard className="h-5 w-5" />
              </span>
              <div>
                <h2 id="plan-title" className="text-[1.05rem] font-bold text-ink-900">
                  Plano actual
                </h2>
                <p className="text-sm text-ink-500">Pagamento por campanha (sem subscrição)</p>
              </div>
            </div>
            <Link
              href="/app/planos"
              className="mt-3 inline-block text-sm font-semibold text-primary-600 hover:underline"
            >
              Planos ainda não publicados — saber mais
            </Link>
          </section>
        </div>
      </div>

      <section
        className="mt-6 rounded-2.5xl border border-ink-100 bg-white shadow-card"
        aria-labelledby="recent-title"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-2 pt-6 sm:px-8">
          <h2 id="recent-title" className="text-[1.35rem] font-bold tracking-tight text-ink-900">
            Campanhas recentes
          </h2>
          <Link href="/app/campanhas" className="text-sm font-semibold text-primary-600 hover:underline">
            Ver todas
          </Link>
        </div>
        {list.length ? (
          <div className="overflow-x-auto px-2 pb-4 sm:px-4">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-bold uppercase tracking-[0.06em] text-ink-400">
                  {[
                    'Campanha',
                    'Estado',
                    'Plataforma',
                    'Investimento',
                    'Período',
                    'Saldo restante',
                    'Acções',
                  ].map((h) => (
                    <th key={h} scope="col" className="whitespace-nowrap px-4 py-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {list.slice(0, 6).map((c) => (
                  <tr key={c.id} className="hover:bg-primary-50/40">
                    <td className="max-w-[260px] truncate px-4 py-3.5 font-semibold text-ink-900">
                      {c.name}
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-ink-700">
                      {PROVIDER_LABEL[c.provider] ?? c.provider}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-ink-700">{formatKz(c.totalMinor)}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-ink-700">
                      {c.startDate ? `${formatDate(c.startDate)} – ${formatDate(c.endDate)}` : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-ink-700">
                      {c.remainingMinor === null || c.remainingMinor === undefined
                        ? '—'
                        : formatKz(c.remainingMinor)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <Link
                        href={`/app/campanhas/${c.id}`}
                        className="font-semibold text-primary-600 hover:underline"
                        aria-label={`Ver campanha ${c.name}`}
                      >
                        Ver
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={Megaphone}
            title="Ainda não tem campanhas"
            description="Crie a primeira em dois passos. A equipa Puro Marketing revê cada campanha antes de a publicar."
            action={
              <Link
                href="/app/campanhas/nova"
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 font-semibold text-white hover:bg-primary-700"
              >
                <Plus className="h-4 w-4" /> Criar campanha
              </Link>
            }
          />
        )}
      </section>
    </>
  );
}
