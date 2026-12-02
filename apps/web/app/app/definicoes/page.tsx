'use client';
import { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Table,
  Td,
  Toast,
} from '@/components/ui';
import { api, ApiError, useApi } from '@/lib/api';
import { useSession } from '@/lib/session';
import { formatDateTime } from '@/lib/utils';

export default function Definicoes() {
  const { me, refresh } = useSession();
  const sessions = useApi<any[]>('/auth/sessions');
  const [setup, setSetup] = useState<any>(null);
  const [code, setCode] = useState('');
  const [toast, setToast] = useState<{ m: string; t: 'success' | 'error' } | null>(null);
  if (!me || sessions.loading) return <LoadingBlock />;
  if (sessions.error) return <ErrorState error={sessions.error} onRetry={sessions.reload} />;
  const act = async (fn: () => Promise<any>, ok: string) => {
    try {
      await fn();
      setToast({ m: ok, t: 'success' });
    } catch (e) {
      setToast({ m: e instanceof ApiError ? e.message : 'Erro', t: 'error' });
    }
  };
  return (
    <>
      <PageHeader title="Definições" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Conta" />
          <CardBody className="space-y-2 text-sm">
            <p>
              {me.user.name} · {me.user.email}{' '}
              {me.user.emailVerified ? (
                <Badge tone="green">E-mail confirmado</Badge>
              ) : (
                <Badge tone="amber">Por confirmar</Badge>
              )}
            </p>
            {!me.user.emailVerified && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => act(() => api.post('/auth/resend-verification'), 'E-mail reenviado.')}
              >
                Reenviar confirmação
              </Button>
            )}
            <p className="text-xs text-slate-500">
              Para exportar ou eliminar os seus dados, abra um pedido em Suporte. Registos financeiros e de
              auditoria são conservados pelo período legal.
            </p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Autenticação de dois factores"
            description="Obrigatória para a equipa interna; recomendada para todos."
          />
          <CardBody className="space-y-3 text-sm">
            {me.user.mfaEnabled ? (
              <Badge tone="green">Activa</Badge>
            ) : setup ? (
              <>
                <p>
                  Adicione esta chave à sua aplicação autenticadora (Google Authenticator, Microsoft
                  Authenticator, etc.):
                </p>
                <code className="block break-all rounded bg-slate-100 p-2 text-xs">{setup.secret}</code>
                <Field label="Código de 6 dígitos" htmlFor="mfa">
                  <Input
                    id="mfa"
                    inputMode="numeric"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </Field>
                <Button
                  onClick={() =>
                    act(async () => {
                      await api.post('/auth/mfa/enable', { code });
                      await refresh();
                      setSetup(null);
                    }, 'MFA activada.')
                  }
                >
                  Confirmar
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                onClick={() => act(async () => setSetup(await api.post('/auth/mfa/setup')), 'Chave gerada.')}
              >
                Activar MFA
              </Button>
            )}
          </CardBody>
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader title="Sessões activas" />
        <Table head={['Dispositivo', 'IP', 'Última actividade', '']}>
          {sessions.data!.map((s) => (
            <tr key={s.id}>
              <Td className="max-w-[260px] truncate">
                {s.userAgent ?? '—'} {s.current && <Badge tone="blue">Esta sessão</Badge>}
              </Td>
              <Td>{s.ip ?? '—'}</Td>
              <Td>{formatDateTime(s.lastSeenAt)}</Td>
              <Td>
                {!s.current && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      act(async () => {
                        await api.del(`/auth/sessions/${s.id}`);
                        sessions.reload();
                      }, 'Sessão terminada.')
                    }
                  >
                    Terminar
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Alert tone="info" className="mt-6">
        Notificações por e-mail: enviadas apenas quando o serviço de e-mail estiver configurado pela Puro
        Marketing. As notificações in-app estão sempre activas.
      </Alert>
      <Toast message={toast?.m ?? null} tone={toast?.t} onClose={() => setToast(null)} />
    </>
  );
}
