'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthCardHeader, AuthLayout } from '@/components/brand/auth-layout';
import {
  AuthCheckbox,
  AuthField,
  AuthInput,
  AuthSubmit,
  PasswordInput,
  SocialAuth,
} from '@/components/brand/auth-form';
import { Alert } from '@/components/ui';
import { api, ApiError, setOrgId } from '@/lib/api';

const schema = z.object({
  email: z.string().email('E-mail inválido'),
  password: z.string().min(1, 'Introduza a palavra-passe'),
  mfaCode: z.string().optional(),
  remember: z.boolean().optional(),
});

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [needMfa, setNeedMfa] = useState(false);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { remember: false },
  });
  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.post<{ isInternal: boolean }>('/auth/login', {
        email: v.email,
        password: v.password,
        mfaCode: v.mfaCode || undefined,
        remember: !!v.remember,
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
  const err = formState.errors;
  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      {error && <Alert tone={needMfa ? 'info' : 'error'}>{error}</Alert>}
      <AuthField label="E-mail" htmlFor="email" error={err.email?.message}>
        <AuthInput
          id="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="nome@empresa.ao"
          aria-invalid={!!err.email}
          aria-describedby={err.email ? 'email-error' : undefined}
          {...register('email')}
        />
      </AuthField>
      <AuthField
        label="Palavra-passe"
        htmlFor="password"
        error={err.password?.message}
        aside={
          <Link href="/recuperar" className="text-[0.95rem] font-semibold text-primary-600 hover:underline">
            Esqueceu-se?
          </Link>
        }
      >
        <PasswordInput
          id="password"
          autoComplete="current-password"
          aria-invalid={!!err.password}
          aria-describedby={err.password ? 'password-error' : undefined}
          {...register('password')}
        />
      </AuthField>
      {needMfa && (
        <AuthField label="Código de dois factores" htmlFor="mfaCode">
          <AuthInput
            id="mfaCode"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            {...register('mfaCode')}
          />
        </AuthField>
      )}
      <AuthCheckbox id="remember" {...register('remember')}>
        Manter sessão iniciada
      </AuthCheckbox>
      <AuthSubmit loading={formState.isSubmitting}>Entrar no Painel</AuthSubmit>
    </form>
  );
}

export default function Entrar() {
  return (
    <AuthLayout
      headline={
        <>
          Bem-vindo de volta ao <br className="hidden sm:block" />
          seu centro de comando.
        </>
      }
      description="Aceda às suas campanhas, métricas e mensagens num só lugar."
    >
      <AuthCardHeader title="Iniciar Sessão" link={{ href: '/registar', label: 'Criar conta nova' }} />
      <Suspense>
        <LoginForm />
      </Suspense>
      <SocialAuth label="Ou entrar com" />
    </AuthLayout>
  );
}
