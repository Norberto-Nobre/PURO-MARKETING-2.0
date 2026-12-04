'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Building2, User } from 'lucide-react';
import { z } from 'zod';
import { normalizeAoPhone } from '@pm2/contracts';
import { AuthCardHeader, AuthLayout } from '@/components/brand/auth-layout';
import {
  AuthCheckbox,
  AuthField,
  AuthInput,
  AuthSubmit,
  PasswordInput,
  SocialAuth,
  authInputCls,
} from '@/components/brand/auth-form';
import { Alert } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

const schema = z
  .object({
    accountType: z.enum(['INDIVIDUAL', 'COMPANY']),
    firstName: z.string().trim().min(2, 'Indique o primeiro nome').max(60),
    lastName: z.string().trim().min(2, 'Indique o último nome').max(60),
    organizationName: z.string().trim().max(160).optional(),
    email: z.string().trim().email('E-mail inválido').max(190),
    phone: z
      .string()
      .trim()
      .refine((v) => normalizeAoPhone(v) !== null, 'Número angolano inválido (ex.: 923 000 000)'),
    password: z
      .string()
      .min(10, 'A palavra-passe deve ter pelo menos 10 caracteres')
      .regex(/[A-Za-z]/, 'Inclua letras')
      .regex(/\d/, 'Inclua números'),
    acceptTerms: z
      .boolean()
      .refine((v) => v, 'É necessário aceitar os Termos de Serviço e a Política de Privacidade'),
  })
  .superRefine((v, ctx) => {
    if (v.accountType === 'COMPANY' && (v.organizationName ?? '').length < 2)
      ctx.addIssue({ code: 'custom', path: ['organizationName'], message: 'Indique o nome da empresa' });
  });
type F = z.infer<typeof schema>;

const TYPES = [
  { value: 'INDIVIDUAL', label: 'Individual', icon: User },
  { value: 'COMPANY', label: 'Empresa', icon: Building2 },
] as const;

export default function Registar() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, watch, setValue } = useForm<F>({
    resolver: zodResolver(schema),
    defaultValues: { accountType: 'INDIVIDUAL', acceptTerms: false },
  });
  const type = watch('accountType');
  const err = formState.errors;
  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post('/auth/register', {
        accountType: v.accountType,
        firstName: v.firstName,
        lastName: v.lastName,
        organizationName: v.accountType === 'COMPANY' ? v.organizationName : undefined,
        email: v.email,
        phone: normalizeAoPhone(v.phone),
        password: v.password,
        acceptTerms: true,
      });
      await api.post('/auth/login', { email: v.email, password: v.password }).catch(() => undefined);
      router.replace('/app/perfil?boas-vindas=1');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Erro inesperado');
    }
  });
  const describedBy = (k: keyof F) => (err[k] ? `${k}-error` : undefined);

  return (
    <AuthLayout
      align="start"
      headline={
        <>
          Potencialize o seu <br className="hidden sm:block" />
          marketing com IA.
        </>
      }
      description="A plataforma líder em gestão de anúncios e automação para o mercado angolano."
    >
      <AuthCardHeader title="Criar conta" link={{ href: '/entrar', label: 'Já tenho conta' }} />
      <form onSubmit={onSubmit} className="space-y-6" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <fieldset>
          <legend className="mb-2 text-[0.8rem] font-bold uppercase tracking-[0.06em] text-ink-700">
            Tipo de conta
          </legend>
          <div
            role="radiogroup"
            aria-label="Tipo de conta"
            className="grid grid-cols-2 gap-1 rounded-2xl bg-field p-1"
          >
            {TYPES.map((t) => {
              const on = type === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setValue('accountType', t.value, { shouldValidate: false })}
                  className={cn(
                    'flex h-12 items-center justify-center gap-2 rounded-xl text-[1rem] font-semibold transition',
                    on ? 'bg-white text-primary-600 shadow-card' : 'text-ink-600 hover:text-primary-600',
                  )}
                >
                  <t.icon className="h-[1.15rem] w-[1.15rem]" aria-hidden />
                  {t.label}
                </button>
              );
            })}
          </div>
        </fieldset>
        {type === 'COMPANY' && (
          <AuthField label="Nome da empresa" htmlFor="organizationName" error={err.organizationName?.message}>
            <AuthInput
              id="organizationName"
              autoComplete="organization"
              placeholder="Ex: Comercial Kwanza, Lda"
              aria-invalid={!!err.organizationName}
              aria-describedby={describedBy('organizationName')}
              {...register('organizationName')}
            />
          </AuthField>
        )}
        <div className="grid gap-6 sm:grid-cols-2 sm:gap-5">
          <AuthField label="Primeiro nome" htmlFor="firstName" error={err.firstName?.message}>
            <AuthInput
              id="firstName"
              autoComplete="given-name"
              placeholder="Ex: João"
              aria-invalid={!!err.firstName}
              aria-describedby={describedBy('firstName')}
              {...register('firstName')}
            />
          </AuthField>
          <AuthField label="Último nome" htmlFor="lastName" error={err.lastName?.message}>
            <AuthInput
              id="lastName"
              autoComplete="family-name"
              placeholder="Ex: Manuel"
              aria-invalid={!!err.lastName}
              aria-describedby={describedBy('lastName')}
              {...register('lastName')}
            />
          </AuthField>
        </div>
        <AuthField label="E-mail" htmlFor="email" error={err.email?.message}>
          <AuthInput
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="nome@empresa.ao"
            aria-invalid={!!err.email}
            aria-describedby={describedBy('email')}
            {...register('email')}
          />
        </AuthField>
        <AuthField label="Telemóvel (WhatsApp)" htmlFor="phone" error={err.phone?.message}>
          <div className="flex overflow-hidden rounded-xl bg-field focus-within:ring-4 focus-within:ring-primary-100">
            <span className="flex items-center border-r border-white bg-secondary-100 px-5 text-[1.02rem] font-semibold text-ink-800">
              +244
            </span>
            <input
              id="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="923 000 000"
              aria-invalid={!!err.phone}
              aria-describedby={describedBy('phone')}
              className={cn(authInputCls, 'rounded-none focus:ring-0')}
              {...register('phone')}
            />
          </div>
        </AuthField>
        <AuthField label="Palavra-passe" htmlFor="password" error={err.password?.message}>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            placeholder="Mínimo 10 caracteres, letras e números"
            aria-invalid={!!err.password}
            aria-describedby={describedBy('password')}
            {...register('password')}
          />
        </AuthField>
        <div>
          <AuthCheckbox
            id="acceptTerms"
            {...register('acceptTerms')}
            aria-describedby={describedBy('acceptTerms')}
          >
            Concordo com os{' '}
            <Link href="/termos" className="font-semibold text-primary-600 hover:underline">
              Termos de Serviço
            </Link>{' '}
            e a{' '}
            <Link href="/privacidade" className="font-semibold text-primary-600 hover:underline">
              Política de Privacidade
            </Link>{' '}
            da PM2.0.{' '}
            <span className="text-accent-600" aria-hidden>
              *
            </span>
          </AuthCheckbox>
          {err.acceptTerms && (
            <p id="acceptTerms-error" role="alert" className="mt-2 text-xs font-medium text-danger-700">
              {err.acceptTerms.message}
            </p>
          )}
        </div>
        <AuthSubmit loading={formState.isSubmitting}>Começar agora gratuitamente</AuthSubmit>
      </form>
      <SocialAuth label="Ou criar com" />
    </AuthLayout>
  );
}
