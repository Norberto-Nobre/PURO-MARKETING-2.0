'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, Field, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

function Inner() {
  const token = useSearchParams().get('token');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (token) {
        await api.post('/auth/reset-password', { token, password: value });
        setMsg({ tone: 'success', text: 'Palavra-passe alterada. Já pode entrar.' });
      } else {
        const r = await api.post<{ message: string }>('/auth/forgot-password', { email: value });
        setMsg({ tone: 'success', text: r.message });
      }
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Erro inesperado' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Field
        label={token ? 'Nova palavra-passe' : 'E-mail da conta'}
        htmlFor="v"
        hint={token ? 'Mínimo 10 caracteres, com letras e números.' : undefined}
      >
        <Input
          id="v"
          type={token ? 'password' : 'email'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
          autoComplete={token ? 'new-password' : 'email'}
        />
      </Field>
      <Button type="submit" className="w-full" loading={busy}>
        {token ? 'Guardar nova palavra-passe' : 'Enviar instruções'}
      </Button>
    </form>
  );
}

export default function Recuperar() {
  return (
    <AuthCard
      title="Recuperar acesso"
      footer={
        <Link href="/entrar" className="text-brand-600 hover:underline">
          Voltar a entrar
        </Link>
      }
    >
      <Suspense>
        <Inner />
      </Suspense>
    </AuthCard>
  );
}
