'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { Alert, LoadingBlock } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function Inner() {
  const token = useSearchParams().get('token');
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (!token) {
      setState('error');
      setMsg('Ligação incompleta.');
      return;
    }
    api
      .post('/auth/verify-email', { token })
      .then(() => setState('ok'))
      .catch((e) => {
        setState('error');
        setMsg(e instanceof ApiError ? e.message : 'Erro inesperado');
      });
  }, [token]);
  if (state === 'loading') return <LoadingBlock label="A confirmar…" />;
  return state === 'ok' ? (
    <Alert tone="success" title="E-mail confirmado">
      Já pode enviar campanhas.{' '}
      <Link href="/app" className="underline">
        Ir para o painel
      </Link>
    </Alert>
  ) : (
    <Alert tone="error">{msg}</Alert>
  );
}
export default function Verificar() {
  return (
    <AuthCard title="Confirmação de e-mail">
      <Suspense>
        <Inner />
      </Suspense>
    </AuthCard>
  );
}
