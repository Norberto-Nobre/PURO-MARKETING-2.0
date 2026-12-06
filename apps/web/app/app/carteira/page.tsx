'use client';
import { useEffect, useState } from 'react';
import { CreditCard, PiggyBank, Receipt, Wallet } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Select,
  Stat,
  Table,
  Td,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { formatDateTime, formatKz, newIdempotencyKey } from '@/lib/utils';

const PSTATUS: Record<string, { l: string; t: any }> = {
  CREATED: { l: 'Criado', t: 'gray' },
  PENDING: { l: 'Pendente', t: 'amber' },
  UNKNOWN: { l: 'Em verificação', t: 'amber' },
  SUCCEEDED: { l: 'Confirmado', t: 'green' },
  FAILED: { l: 'Falhou', t: 'red' },
  EXPIRED: { l: 'Expirado', t: 'gray' },
  CANCELLED: { l: 'Cancelado', t: 'gray' },
  MISMATCH: { l: 'Em reconciliação', t: 'red' },
};
const METHOD: Record<string, string> = { GPO: 'Multicaixa Express', REF: 'Referência', UMM: 'Unitel Money' };

export default function Carteira() {
  const w = useApi<any>('/wallet');
  const tx = useApi<any[]>('/wallet/transactions');
  const pays = useApi<any[]>('/payments');
  const rec = useApi<any[]>('/receipts');
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [key, setKey] = useState(newIdempotencyKey('topup'));
  // Atalho do cabeçalho/dashboard ("Carregar"): abre o formulário de carregamento (nunca cobra sem confirmação).
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('carregar') === '1') setOpen(true);
  }, []);
  if (w.loading) return <LoadingBlock />;
  if (w.error) return <ErrorState error={w.error} onRetry={w.reload} />;
  const topup = async () => {
    setErr(null);
    const kz = Number(amount.replace(/\D/g, ''));
    if (!kz || kz < 100) return setErr('Montante mínimo: 100 Kz');
    if (!method) return setErr('Escolha o método');
    setBusy(true);
    try {
      const r = await api.post('/wallet/topup', {
        amountMinor: kz * 100,
        method,
        phoneNumber: phone || undefined,
        idempotencyKey: key,
      });
      setResult(r);
      pays.reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Erro');
    } finally {
      setBusy(false);
    }
  };
  const refresh = async (id: string) => {
    const r = await api.post(`/payments/${id}/refresh`);
    setToast(`Estado: ${PSTATUS[r.status]?.l ?? r.status}`);
    pays.reload();
    w.reload();
    tx.reload();
    rec.reload();
  };
  return (
    <>
      <PageHeader
        title="Carteira"
        description={w.data.disclaimer}
        actions={
          <Button
            onClick={() => {
              setOpen(true);
              setResult(null);
              setKey(newIdempotencyKey('topup'));
            }}
            disabled={!w.data.paymentMethods.length}
          >
            <CreditCard className="h-4 w-4" /> Carregar saldo
          </Button>
        }
      />
      {w.data.paymentEnvironment !== 'production' && (
        <Alert tone="info" className="mb-4">
          Pagamentos em ambiente <b>{w.data.paymentEnvironment}</b>: nenhum dinheiro real é movimentado.
        </Alert>
      )}
      {!w.data.paymentMethods.length && (
        <Alert tone="warning" className="mb-4">
          Pagamentos indisponíveis: a integração AppyPay ainda não está configurada.
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Disponível" value={formatKz(w.data.availableMinor)} icon={Wallet} />
        <Stat label="Reservado" value={formatKz(w.data.reservedMinor)} icon={PiggyBank} tone="amber" />
        <Stat
          label="Pagamentos pendentes"
          value={formatKz(w.data.pendingMinor)}
          hint={`${w.data.pendingCount} pedido(s)`}
          icon={CreditCard}
          tone="blue"
        />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Movimentos" />
          {tx.loading ? (
            <LoadingBlock />
          ) : (
            <Table
              head={['Data', 'Movimento', 'Disponível', 'Reservado']}
              empty={<EmptyState title="Sem movimentos" />}
            >
              {(tx.data ?? []).map((t) => (
                <tr key={t.id}>
                  <Td>{formatDateTime(t.at)}</Td>
                  <Td className="max-w-[220px] truncate" title={t.description}>
                    {t.typeLabel}
                  </Td>
                  <Td
                    className={
                      t.availableDeltaMinor < 0
                        ? 'text-red-600'
                        : t.availableDeltaMinor > 0
                          ? 'text-emerald-700'
                          : ''
                    }
                  >
                    {t.availableDeltaMinor ? formatKz(t.availableDeltaMinor) : '—'}
                  </Td>
                  <Td>{t.reservedDeltaMinor ? formatKz(t.reservedDeltaMinor) : '—'}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title="Pagamentos" />
          {pays.loading ? (
            <LoadingBlock />
          ) : (
            <Table
              head={['Data', 'Método', 'Montante', 'Estado', '']}
              empty={<EmptyState title="Sem pagamentos" />}
            >
              {(pays.data ?? []).map((p) => (
                <tr key={p.id}>
                  <Td>{formatDateTime(p.createdAt)}</Td>
                  <Td>{METHOD[p.method]}</Td>
                  <Td>{formatKz(p.amountMinor)}</Td>
                  <Td>
                    <Badge tone={PSTATUS[p.status]?.t}>{PSTATUS[p.status]?.l ?? p.status}</Badge>
                  </Td>
                  <Td>
                    {['PENDING', 'UNKNOWN'].includes(p.status) && (
                      <Button size="sm" variant="secondary" onClick={() => refresh(p.id)}>
                        Verificar
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader
          title="Recibos"
          description="Recibos internos não fiscais. Facturas certificadas dependem de integração fiscal validada."
        />
        <Table
          head={['Número', 'Data', 'Montante']}
          empty={<EmptyState icon={Receipt} title="Sem recibos" />}
        >
          {(rec.data ?? []).map((r) => (
            <tr key={r.id}>
              <Td>{r.number}</Td>
              <Td>{formatDateTime(r.issuedAt)}</Td>
              <Td>{formatKz(r.amountMinor)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Carregar saldo"
        footer={
          !result ? (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button loading={busy} onClick={topup}>
                Gerar pagamento
              </Button>
            </>
          ) : (
            <Button
              onClick={() => {
                setOpen(false);
                w.reload();
              }}
            >
              Fechar
            </Button>
          )
        }
      >
        {result ? (
          <div className="space-y-3 text-sm">
            <Alert tone="info" title="Pagamento criado">
              {result.reference ? (
                <>
                  Entidade <b>{result.reference.entity}</b> · Referência <b>{result.reference.number}</b> ·{' '}
                  {formatKz(result.amountMinor)}
                </>
              ) : (
                <>
                  Confirme {formatKz(result.amountMinor)} no telemóvel {result.phoneMasked}.
                </>
              )}
            </Alert>
            <p>O saldo só é creditado após confirmação servidor-servidor do fornecedor.</p>
            <Button variant="secondary" onClick={() => refresh(result.id)}>
              Verificar pagamento
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {err && <Alert tone="error">{err}</Alert>}
            <Field label="Montante (Kz)" htmlFor="amt">
              <Input
                id="amt"
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field label="Método" htmlFor="met">
              <Select id="met" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="" disabled>
                  Escolha…
                </option>
                {w.data.paymentMethods.map((m: string) => (
                  <option key={m} value={m}>
                    {METHOD[m]}
                  </option>
                ))}
              </Select>
            </Field>
            {method === 'GPO' && (
              <Field label="Telemóvel" htmlFor="ph">
                <Input
                  id="ph"
                  inputMode="tel"
                  placeholder="9XX XXX XXX"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </Field>
            )}
          </div>
        )}
      </Modal>
      <Toast message={toast} onClose={() => setToast(null)} />
    </>
  );
}
