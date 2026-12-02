'use client';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, CardBody, CardHeader, Field, Input, Select, Table, Td } from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { useSession } from '@/lib/session';

type Treatment = 'REFUND_FEE' | 'PROPORTIONAL_FEE' | 'CHARGE_FEE';
const TREATMENTS: Record<Treatment, string> = {
  REFUND_FEE: 'Devolver a taxa',
  PROPORTIONAL_FEE: 'Taxa proporcional à entrega',
  CHARGE_FEE: 'Cobrar a taxa integral',
};
const ROWS: { key: string; label: string }[] = [
  { key: 'rejectedBeforeDelivery', label: 'Rejeitada antes de iniciar a veiculação' },
  { key: 'cancelledBeforeDelivery', label: 'Cancelada antes da publicação/veiculação' },
  { key: 'technicalFailureBeforeDelivery', label: 'Falha técnica da PM2.0 antes da veiculação' },
  { key: 'cancelledAfterStart', label: 'Cancelada (ou rejeitada) depois de iniciar' },
  { key: 'completed', label: 'Concluída normalmente' },
  { key: 'completedWithoutDelivery', label: 'Período terminado sem veiculação' },
];

/** Política de devoluções (FIN-3): a mídia não consumida é sempre devolvida; aqui define-se a taxa. */
export function RefundPolicyCard({ onToast }: { onToast: (m: string, t: 'success' | 'error') => void }) {
  const { me } = useSession();
  const canEdit = !!me?.user.permissions.includes('finance.fees.manage');
  const p = useApi<any>('/admin/finance/refund-policy');
  const pending = useApi<any[]>('/admin/finance/settlements?status=PENDING');
  const [form, setForm] = useState<Record<string, any> | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (p.data?.policy) setForm(p.data.policy);
  }, [p.data]);
  if (!p.data || !form) return null;
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/admin/finance/refund-policy', {
        policy: { ...form, settlementDelayHours: Number(form.settlementDelayHours) },
        reason,
        confirm: true,
      });
      setReason('');
      onToast('Política actualizada (aplica-se a novas reservas).', 'success');
      p.reload();
    } catch (e) {
      onToast(e instanceof ApiError ? e.message : 'Erro', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="mt-6">
      <CardHeader title="Política de devoluções" />
      <CardBody className="space-y-4 text-sm">
        <Alert tone="info">
          O investimento de mídia não consumido é sempre devolvido, e só depois da reconciliação do gasto
          externo. Todas as devoluções são lançamentos do ledger (idempotentes e auditados). Alterações
          aplicam-se apenas a campanhas pagas a partir de agora; as já pagas mantêm a política contratada.
        </Alert>
        <div className="grid gap-3 md:grid-cols-2">
          {ROWS.map((r) => (
            <Field key={r.key} label={r.label} htmlFor={`rp-${r.key}`}>
              <Select
                id={`rp-${r.key}`}
                value={form[r.key]}
                disabled={!canEdit}
                onChange={(e) => setForm({ ...form, [r.key]: e.target.value })}
              >
                {Object.entries(TREATMENTS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
          <Field label="Prazo de reporte antes da liquidação (horas)" htmlFor="rp-delay">
            <Input
              id="rp-delay"
              type="number"
              min={1}
              max={720}
              value={form.settlementDelayHours}
              disabled={!canEdit}
              onChange={(e) => setForm({ ...form, settlementDelayHours: e.target.value })}
            />
          </Field>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[280px] flex-1">
              <Field label="Justificação da alteração" htmlFor="rp-reason">
                <Input id="rp-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            </div>
            <Button loading={busy} disabled={reason.trim().length < 5} onClick={save}>
              Guardar política
            </Button>
          </div>
        )}
        {p.data.updatedAt && (
          <p className="text-xs text-slate-500">Última alteração: {formatDateTime(p.data.updatedAt)}</p>
        )}
        <h3 className="pt-2 font-semibold">Liquidações pendentes ({pending.data?.length ?? 0})</h3>
        <Table head={['Campanha', 'Situação', 'Liquidar após', 'Última tentativa']}>
          {(pending.data ?? []).slice(0, 50).map((s) => (
            <tr key={s.id}>
              <Td>
                <a className="text-brand-700 underline" href={`/admin/campanhas/${s.campaignId}`}>
                  {s.campaignId.slice(-8)}
                </a>
              </Td>
              <Td>{s.terminal}</Td>
              <Td>{formatDateTime(s.settleAfter)}</Td>
              <Td className="max-w-[260px] truncate" title={s.lastError ?? ''}>
                {s.lastError ?? '—'}
              </Td>
            </tr>
          ))}
        </Table>
      </CardBody>
    </Card>
  );
}
