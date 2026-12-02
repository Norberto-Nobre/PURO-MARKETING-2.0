'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema } from '@pm2/contracts';
import { z } from 'zod';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, Field, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';

type F = z.input<typeof registerSchema>;

export default function Registar() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<F>({ resolver: zodResolver(registerSchema) as any });
  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post('/auth/register', v);
      await api.post('/auth/login', { email: v.email, password: v.password }).catch(() => undefined);
      router.replace('/app/perfil?boas-vindas=1');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Erro inesperado');
    }
  });
  const err = formState.errors;
  return (
    <AuthCard
      title="Criar conta"
      subtitle="Configure o seu negócio uma vez e crie anúncios em dois passos."
      footer={
        <>
          Já tem conta?{' '}
          <Link href="/entrar" className="font-medium text-brand-600 hover:underline">
            Entrar
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="O seu nome" htmlFor="name" error={err.name?.message} required>
          <Input id="name" autoComplete="name" aria-invalid={!!err.name} {...register('name')} />
        </Field>
        <Field
          label="Nome da empresa"
          htmlFor="organizationName"
          error={err.organizationName?.message}
          required
        >
          <Input
            id="organizationName"
            autoComplete="organization"
            aria-invalid={!!err.organizationName}
            {...register('organizationName')}
          />
        </Field>
        <Field label="E-mail" htmlFor="email" error={err.email?.message} required>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            aria-invalid={!!err.email}
            {...register('email')}
          />
        </Field>
        <Field
          label="Palavra-passe"
          htmlFor="password"
          error={err.password?.message}
          hint="Mínimo 10 caracteres, com letras e números."
          required
        >
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            aria-invalid={!!err.password}
            {...register('password')}
          />
        </Field>
        <label className="flex items-start gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 rounded border-slate-300"
            {...register('acceptTerms')}
          />
          <span>
            Aceito os{' '}
            <Link href="/termos" className="text-brand-600 underline">
              termos
            </Link>{' '}
            e a{' '}
            <Link href="/privacidade" className="text-brand-600 underline">
              política de privacidade
            </Link>
            .
          </span>
        </label>
        {err.acceptTerms && (
          <p className="text-xs text-red-600" role="alert">
            {err.acceptTerms.message as string}
          </p>
        )}
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>
          Criar conta
        </Button>
      </form>
    </AuthCard>
  );
}
