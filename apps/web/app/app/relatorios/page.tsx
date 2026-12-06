'use client';
import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  Table,
  Td,
} from '@/components/ui';
import { useApi } from '@/lib/api';
import { formatDateTime, formatKz, formatNumber } from '@/lib/utils';

export default function Relatorios() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const camps = useApi<any[]>('/campaigns');
  const qs = new URLSearchParams({
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(campaignId ? { campaignId } : {}),
  }).toString();
  const { data, error, loading, reload } = useApi<any>(`/reports/summary?${qs}`);
  return (
    <>
      <PageHeader
        title="Relatórios"
        description="Métricas reais por plataforma, com data da última sincronização."
        actions={
          <>
            <a
              href={`/api/reports/export.csv?${qs}`}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium hover:bg-slate-50"
            >
              <Download className="h-4 w-4" /> CSV
            </a>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> PDF
            </Button>
          </>
        }
      />
      <Card className="mb-6">
        <CardBody className="grid gap-4 sm:grid-cols-4">
          <Field label="De" htmlFor="from">
            <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Até" htmlFor="to">
            <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Campanha" htmlFor="camp">
            <Select id="camp" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
              <option value="">Todas</option>
              {(camps.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Plataforma" htmlFor="pl">
            <Select id="pl" disabled>
              <option>Meta</option>
            </Select>
          </Field>
        </CardBody>
      </Card>
      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data.providers.length ? (
        <Card>
          <EmptyState
            title="Sem dados no período"
            description="As métricas aparecem após veiculação e sincronização."
          />
        </Card>
      ) : (
        <>
          {data.mock && (
            <Alert tone="info" className="mb-4">
              Dados mock de demonstração.
            </Alert>
          )}
          <Card className="mb-6">
            <CardHeader
              title="Por plataforma"
              description={`Última sincronização: ${formatDateTime(data.lastSyncAt)}`}
            />
            <Table
              head={[
                'Plataforma',
                'Gasto',
                'Impressões',
                'Cliques',
                'CTR',
                'CPC',
                'CPM',
                'Custo/conversa',
                'Custo/lead',
              ]}
            >
              {data.providers.map((p: any) => (
                <tr key={p.provider + p.currency}>
                  <Td>
                    {p.provider} <Badge>{p.currency}</Badge>
                  </Td>
                  <Td>{formatKz(p.spendMinor)}</Td>
                  <Td>{formatNumber(p.impressions)}</Td>
                  <Td>{formatNumber(p.clicks)}</Td>
                  <Td>{p.ctr !== null ? (p.ctr * 100).toFixed(2) + '%' : '—'}</Td>
                  <Td>{formatKz(p.cpcMinor)}</Td>
                  <Td>{formatKz(p.cpmMinor)}</Td>
                  <Td>{formatKz(p.costPerConversationMinor)}</Td>
                  <Td>{formatKz(p.costPerLeadMinor)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card>
            <CardHeader title="Gasto diário" />
            <CardBody>
              <div className="h-64">
                <ResponsiveContainer>
                  <BarChart data={data.daily.map((r: any) => ({ ...r, kz: r.spendMinor / 100 }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--pm-border)" />
                    <XAxis dataKey="date" fontSize={12} tickFormatter={(v) => v.slice(5)} />
                    <YAxis fontSize={12} width={70} />
                    <Tooltip formatter={(v: any) => formatKz(Number(v) * 100)} />
                    <Bar dataKey="kz" name="Gasto" fill="var(--pm-primary)" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardBody>
          </Card>
          <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-slate-500">
            {data.notes.map((n: string) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
