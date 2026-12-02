'use client';
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { SessionProvider, useSession } from '@/lib/session';
import { Shell } from '@/components/shell';
import { ADMIN_NAV } from '@/components/admin-nav';
import { Alert, Button, Card, CardBody, CardHeader, Field, Input, LoadingBlock } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function MfaGate({ children }: { children: React.ReactNode }) {
  const { me, loading, refresh } = useSession();
  const [setup, setSetup] = useState<any>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (loading || !me) return <LoadingBlock />;
  if (!me.user.internalRoles.length)
    return (
      <Alert tone="error" title="Sem acesso">
        Esta área é reservada à equipa da Puro Marketing.
      </Alert>
    );
  if (me.user.mfaEnabled && me.session.mfaVerified) return <>{children}</>;
  const submit = async () => {
    setErr(null);
    try {
      if (me.user.mfaEnabled) await api.post('/auth/mfa/verify', { code });
      else await api.post('/auth/mfa/enable', { code });
      await refresh();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Erro');
    }
  };
  return (
    <Card className="mx-auto max-w-md">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-brand-600" /> Verificação de dois factores
          </span>
        }
        description="Obrigatória para aceder à administração."
      />
      <CardBody className="space-y-4">
        {err && <Alert tone="error">{err}</Alert>}
        {!me.user.mfaEnabled && !setup && (
          <Button onClick={async () => setSetup(await api.post('/auth/mfa/setup'))}>Configurar MFA</Button>
        )}
        {setup && (
          <>
            <p className="text-sm">Chave para a aplicação autenticadora:</p>
            <code className="block break-all rounded bg-slate-100 p-2 text-xs">{setup.secret}</code>
          </>
        )}
        {(me.user.mfaEnabled || setup) && (
          <>
            <Field label="Código de 6 dígitos" htmlFor="code">
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <Button onClick={submit}>Confirmar</Button>
          </>
        )}
      </CardBody>
    </Card>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <Shell items={ADMIN_NAV} area="admin">
        <MfaGate>{children}</MfaGate>
      </Shell>
    </SessionProvider>
  );
}
