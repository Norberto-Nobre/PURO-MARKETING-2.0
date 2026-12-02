'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button } from '@/components/ui';
import { api, ApiError, setOrgId } from '@/lib/api';

function Inner() {
  const token = useSearchParams().get('token');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ organizationId: string }>('/memberships/accept', { token });
      setOrgId(r.organizationId);
      setMsg({ tone: 'success', text: 'Convite aceite.' });
    } catch (e) {
      setMsg({
        tone: 'error',
        text:
          e instanceof ApiError
            ? e.status === 401
              ? 'Entre ou crie conta com o e-mail convidado e volte a abrir esta ligação.'
              : e.message
            : 'Erro',
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      {msg && (
        <Alert tone={msg.tone}>
          {msg.text}{' '}
          {msg.tone === 'success' && (
            <Link href="/app" className="underline">
              Abrir painel
            </Link>
          )}
        </Alert>
      )}
      <Button onClick={accept} loading={busy} className="w-full" disabled={!token}>
        Aceitar convite
      </Button>
    </div>
  );
}
export default function Convite() {
  return (
    <AuthCard title="Convite para equipa" subtitle="Precisa de ter sessão iniciada com o e-mail convidado.">
      <Suspense>
        <Inner />
      </Suspense>
    </AuthCard>
  );
}
