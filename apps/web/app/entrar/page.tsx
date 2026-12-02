'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, Field, Input } from '@/components/ui';
import { api, ApiError, setOrgId } from '@/lib/api';

const schema = z.object({
  email: z.string().email('E-mail inválido'),
  password: z.string().min(1, 'Introduza a palavra-passe'),
  mfaCode: z.string().optional(),
});

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [needMfa, setNeedMfa] = useState(false);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
  });
  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.post<{ isInternal: boolean }>('/auth/login', {
        email: v.email,
        password: v.password,
        mfaCode: v.mfaCode || undefined,
      });
      setOrgId(null);
      const back = params.get('voltar');
      router.replace(
        back && back.startsWith('/') && !back.startsWith('//') ? back : r.isInternal ? '/admin' : '/app',
      );
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MFA_REQUIRED') {
        setNeedMfa(true);
        setError('Introduza o código da sua aplicação autenticadora.');
      } else setError(e instanceof ApiError ? e.message : 'Erro inesperado');
    }
  });
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {error && <Alert tone={needMfa ? 'info' : 'error'}>{error}</Alert>}
      <Field label="E-mail" htmlFor="email" error={formState.errors.email?.message}>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          aria-invalid={!!formState.errors.email}
          {...register('email')}
        />
      </Field>
      <Field label="Palavra-passe" htmlFor="password" error={formState.errors.password?.message}>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          aria-invalid={!!formState.errors.password}
          {...register('password')}
        />
      </Field>
      {needMfa && (
        <Field label="Código de dois factores" htmlFor="mfaCode">
          <Input
            id="mfaCode"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            {...register('mfaCode')}
          />
        </Field>
      )}
      <Button type="submit" className="w-full" loading={formState.isSubmitting}>
        Entrar
      </Button>
      <p className="text-center text-sm">
        <Link href="/recuperar" className="text-brand-600 hover:underline">
          Esqueci-me da palavra-passe
        </Link>
      </p>
    </form>
  );
}

export default function Entrar() {
  return (
    <AuthCard
      title="Entrar na PM2.0"
      subtitle="Aceda ao painel da sua empresa."
      footer={
        <>
          Ainda não tem conta?{' '}
          <Link href="/registar" className="font-medium text-brand-600 hover:underline">
            Criar conta
          </Link>
        </>
      }
    >
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthCard>
  );
}
