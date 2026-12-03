'use client';
import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Table,
  Td,
} from '@/components/ui';
import { AudienceTabs } from '@/components/admin/audience-tabs';
import { useApi } from '@/lib/api';
import { formatKz, formatNumber } from '@/lib/utils';
import { OBJECTIVE_LABEL } from '@/lib/labels';

const RESULT_LABEL: Record<string, string> = {
  conversations: 'Conversas',
  leads: 'Leads',
  clicks: 'Cliques',
  impressions: 'Impressões',
};

function money(minor: number | null, currency: string) {
  if (minor == null) return '—';
  if (currency === 'AOA') return formatKz(minor, true);
  return `${(minor / 100).toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

export default function DesempenhoPublicos() {
  const [f, setF] = useState({ from: '', to: '', objective: '', includeTestData: false });
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (f.from) p.set('from', f.from);
    if (f.to) p.set('to', f.to);
    if (f.objective) p.set('objective', f.objective);
    if (f.includeTestData) p.set('includeTestData', 'true');
    return p.toString();
  }, [f]);
  const { data, error, loading, reload } = useApi<any>(`/admin/audiences/performance${qs ? `?${qs}` : ''}`);
  // Agrupa por objectivo + plataforma + moeda: só se comparam públicos dentro do mesmo grupo.
  const groups = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const r of data?.rows ?? []) {
      const k = `${r.objective}|${r.provider}|${r.currency}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [data]);

  return (
    <>
      <PageHeader
        title="Desempenho dos Públicos"
        description="Resultados reais por público, versão do modelo, objectivo e plataforma. Apenas leitura: nunca altera campanhas activas ou aprovadas."
      />
      <AudienceTabs />
      <Card className="mb-6">
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="De" htmlFor="pf-from">
            <Input
              id="pf-from"
              type="date"
              value={f.from}
              onChange={(e) => setF((x) => ({ ...x, from: e.target.value }))}
            />
          </Field>
          <Field label="Até" htmlFor="pf-to">
            <Input
              id="pf-to"
              type="date"
              value={f.to}
              onChange={(e) => setF((x) => ({ ...x, to: e.target.value }))}
            />
          </Field>
          <Field label="Objectivo" htmlFor="pf-obj">
            <Select
              id="pf-obj"
              value={f.objective}
              onChange={(e) => setF((x) => ({ ...x, objective: e.target.value }))}
            >
              <option value="">Todos</option>
              {Object.entries(OBJECTIVE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v as string}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={f.includeTestData}
              onChange={(e) => setF((x) => ({ ...x, includeTestData: e.target.checked }))}
            />
            Incluir dados de teste
          </label>
        </CardBody>
      </Card>
      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : (
        <div className="space-y-6">
          <Alert tone="info">{data.note}</Alert>
          {data.excludedTestRows > 0 && !f.includeTestData && (
            <p className="text-xs text-slate-500">
              {data.excludedTestRows} registo(s) de teste/simulação excluído(s).
            </p>
          )}
          {!groups.length && (
            <Card>
              <CardBody className="py-10 text-center text-sm text-slate-500">
                Ainda não há métricas reais de campanhas para este período.
              </CardBody>
            </Card>
          )}
          {groups.map(([k, rows]) => {
            const [objective, provider, currency] = k.split('|');
            const metric = rows[0].resultMetric;
            return (
              <Card key={k}>
                <CardHeader
                  title={`${OBJECTIVE_LABEL[objective] ?? objective} · ${provider} · ${currency}`}
                  description={
                    metric
                      ? `Resultado: ${RESULT_LABEL[metric]}${metric === 'impressions' ? ' (custo por 1.000)' : ''}. Ordenado do menor custo por resultado.`
                      : 'Resultado indisponível para este objectivo (conversões ainda não são recolhidas).'
                  }
                />
                <Table
                  head={[
                    'Público',
                    'Nicho',
                    'Versão',
                    'Campanhas',
                    'Investimento (Kz)',
                    'Gasto',
                    'Impressões',
                    'Cliques',
                    'Conversas',
                    'Leads',
                    'Conversões',
                    'Custo/resultado',
                    'Evolução semanal',
                  ]}
                >
                  {rows.map((r: any, i: number) => (
                    <tr key={i}>
                      <Td className="font-medium">
                        {r.templateName ?? r.templateSlug}
                        {r.isTestData && (
                          <Badge tone="amber" className="ml-1">
                            teste
                          </Badge>
                        )}
                      </Td>
                      <Td>{r.niche ?? '—'}</Td>
                      <Td>{r.modelVersion ? `v${r.modelVersion}` : '—'}</Td>
                      <Td>{r.campaigns}</Td>
                      <Td>{formatKz(r.investedAoaMinor)}</Td>
                      <Td>{money(r.spendMinor, r.currency)}</Td>
                      <Td>{formatNumber(r.impressions)}</Td>
                      <Td>{formatNumber(r.clicks)}</Td>
                      <Td>{formatNumber(r.conversations)}</Td>
                      <Td>{formatNumber(r.leads)}</Td>
                      <Td title="Ainda não recolhidas">—</Td>
                      <Td className="font-medium">{money(r.costPerResultMinor, r.currency)}</Td>
                      <Td className="text-xs text-slate-500">
                        {r.timeline.slice(-6).map((w: any) => (
                          <span key={w.week} className="block">
                            {w.week}: {money(w.spendMinor, r.currency)}
                            {w.results != null ? ` · ${formatNumber(w.results)}` : ''}
                          </span>
                        ))}
                      </Td>
                    </tr>
                  ))}
                </Table>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
