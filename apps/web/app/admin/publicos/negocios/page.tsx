'use client';
import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Select,
  Table,
  Td,
  Textarea,
  Toast,
} from '@/components/ui';
import { AudienceTabs } from '@/components/admin/audience-tabs';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDate } from '@/lib/utils';

const STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'gray' | 'blue' }> = {
  AUTO_ASSOCIATED: { label: 'Associado automaticamente', tone: 'blue' },
  PENDING_REVIEW: { label: 'A rever', tone: 'amber' },
  CONFIRMED: { label: 'Confirmado', tone: 'green' },
  REJECTED: { label: 'Rejeitado', tone: 'gray' },
};
const EVENT: Record<string, string> = {
  CREATED: 'Criado',
  REUSED: 'Reutilizado',
  CONFIRMED: 'Confirmado',
  REASSIGNED: 'Reatribuído',
  REJECTED: 'Rejeitado',
};

export default function NegociosAssociados() {
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useApi<any[]>(
    `/admin/business-associations${status ? `?status=${status}` : ''}`,
  );
  const templates = useApi<any[]>('/admin/audiences');
  const [review, setReview] = useState<any>(null);
  const [form, setForm] = useState({ action: 'CONFIRM', templateSlug: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);

  async function submit() {
    setBusy(true);
    try {
      await api.post(`/admin/business-associations/${review.id}/review`, {
        action: form.action,
        templateSlug: form.action === 'REASSIGN' ? form.templateSlug : undefined,
        reason: form.reason,
      });
      setToast({ m: 'Revisão registada. Aplica-se apenas a campanhas futuras.', t: 'success' });
      setReview(null);
      reload();
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Negócios associados"
        description="Negócios indicados como «Outro», associados automaticamente ao público mais próximo e guardados para reutilização. As alterações só afectam campanhas futuras."
        actions={
          <Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        }
      />
      <AudienceTabs />
      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : (
        <Card>
          <Table
            head={['Negócio', 'Público', 'Estado', 'Utilizações', 'Histórico', '']}
            empty={!data!.length ? 'Ainda não há negócios associados.' : undefined}
          >
            {data!.map((a) => (
              <tr key={a.id}>
                <Td className="font-medium">
                  {a.label}
                  <span className="block text-[11px] text-slate-400">
                    confiança {a.confidence} · {a.organizations} organização(ões)
                  </span>
                </Td>
                <Td>{a.templateName ?? '—'}</Td>
                <Td>
                  <Badge tone={STATUS[a.status]?.tone ?? 'gray'}>{STATUS[a.status]?.label ?? a.status}</Badge>
                </Td>
                <Td>{a.usageCount}</Td>
                <Td className="text-xs text-slate-500">
                  {a.history.slice(0, 3).map((h: any, i: number) => (
                    <span key={i} className="block">
                      {formatDate(String(h.createdAt).slice(0, 10))} · {EVENT[h.event] ?? h.event}
                      {h.toSlug && h.fromSlug !== h.toSlug ? ` → ${h.toSlug}` : ''}
                    </span>
                  ))}
                </Td>
                <Td>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setReview(a);
                      setForm({
                        action: a.templateSlug ? 'CONFIRM' : 'REASSIGN',
                        templateSlug: '',
                        reason: '',
                      });
                    }}
                  >
                    Rever
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      <Modal
        open={!!review}
        onClose={() => setReview(null)}
        title={`Rever «${review?.label ?? ''}»`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setReview(null)}>
              Cancelar
            </Button>
            <Button onClick={submit} loading={busy} disabled={form.reason.trim().length < 3}>
              Guardar revisão
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Decisão" htmlFor="ba-action">
            <Select
              id="ba-action"
              value={form.action}
              onChange={(e) => setForm((f) => ({ ...f, action: e.target.value }))}
            >
              <option value="CONFIRM" disabled={!review?.templateSlug}>
                Confirmar público actual
              </option>
              <option value="REASSIGN">Reatribuir a outro público</option>
              <option value="REJECT">Rejeitar (exige revisão manual)</option>
            </Select>
          </Field>
          {form.action === 'REASSIGN' && (
            <Field label="Novo público" htmlFor="ba-tpl">
              <Select
                id="ba-tpl"
                value={form.templateSlug}
                onChange={(e) => setForm((f) => ({ ...f, templateSlug: e.target.value }))}
              >
                <option value="">Escolha…</option>
                {(templates.data ?? [])
                  .filter((t) => t.status === 'PUBLISHED')
                  .map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name} — {t.category}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
          <Field label="Justificação" htmlFor="ba-reason" required>
            <Textarea
              id="ba-reason"
              value={form.reason}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
            />
          </Field>
          <p className="text-xs text-slate-500">
            Campanhas já submetidas, aprovadas ou activas mantêm o público com que foram enviadas.
          </p>
        </div>
      </Modal>
      {toast && <Toast message={toast.m} tone={toast.t} onClose={() => setToast(null)} />}
    </>
  );
}
