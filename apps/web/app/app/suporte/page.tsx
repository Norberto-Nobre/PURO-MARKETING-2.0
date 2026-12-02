'use client';
import { useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Textarea,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export default function Suporte() {
  const { data, loading, reload } = useApi<any[]>('/support/tickets');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/support/tickets', { subject, body });
      setSubject('');
      setBody('');
      setToast({ m: 'Pedido enviado.', t: 'success' });
      reload();
    } catch (err) {
      setToast({ m: err instanceof ApiError ? err.message : 'Erro', t: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Suporte" description="Fale com a equipa da Puro Marketing." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Novo pedido" />
          <CardBody>
            <form className="space-y-4" onSubmit={send}>
              <Field label="Assunto" htmlFor="sub">
                <Input
                  id="sub"
                  required
                  minLength={3}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </Field>
              <Field label="Mensagem" htmlFor="msg">
                <Textarea
                  id="msg"
                  required
                  minLength={5}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </Field>
              <Button type="submit" loading={busy}>
                Enviar
              </Button>
            </form>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Os meus pedidos" />
          {loading ? (
            <LoadingBlock />
          ) : !data?.length ? (
            <EmptyState icon={LifeBuoy} title="Sem pedidos" />
          ) : (
            <ul className="divide-y">
              {data.map((t) => (
                <li key={t.id} className="px-5 py-3 text-sm">
                  <p className="font-medium">
                    {t.subject} <Badge>{t.status}</Badge>
                  </p>
                  <p className="text-xs text-slate-500">{formatDateTime(t.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
