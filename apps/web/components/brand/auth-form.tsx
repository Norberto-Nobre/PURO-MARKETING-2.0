'use client';
import * as React from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Campo das telas de autenticação: rótulo em maiúsculas e caixa azul suave sem borda (versão anterior). */
export function AuthField({
  label,
  htmlFor,
  error,
  aside,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[0.8rem] font-bold uppercase tracking-[0.06em] text-ink-700">
          {label}
        </label>
        {aside}
      </div>
      {children}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs font-medium text-danger-700">
          {error}
        </p>
      )}
    </div>
  );
}

export const authInputCls =
  'h-14 w-full rounded-xl border border-transparent bg-field px-5 text-[1.02rem] text-ink-900 placeholder:text-ink-400 transition focus:border-primary-300 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-100 aria-[invalid=true]:border-danger-400 disabled:opacity-60';

export const AuthInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...p }, ref) => <input ref={ref} className={cn(authInputCls, className)} {...p} />,
);
AuthInput.displayName = 'AuthInput';

/** Palavra-passe com botão mostrar/ocultar (acessível por teclado e leitor de ecrã). */
export const PasswordInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...p }, ref) => {
    const [show, setShow] = React.useState(false);
    return (
      <div className="relative">
        <input
          ref={ref}
          type={show ? 'text' : 'password'}
          className={cn(authInputCls, 'pr-14', className)}
          {...p}
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-label={show ? 'Ocultar palavra-passe' : 'Mostrar palavra-passe'}
          aria-pressed={show}
          className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-ink-400 hover:bg-primary-100 hover:text-primary-600"
        >
          {show ? <Eye className="h-5 w-5" /> : <EyeOff className="h-5 w-5" />}
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = 'PasswordInput';

export function AuthSubmit({ loading, children }: { loading?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={loading}
      aria-busy={loading || undefined}
      className="flex h-[3.6rem] w-full items-center justify-center gap-2 rounded-xl bg-primary-700 text-[1.05rem] font-bold text-white shadow-soft transition hover:bg-primary-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-200 disabled:opacity-70"
    >
      {loading && <Loader2 className="h-5 w-5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function AuthCheckbox({
  id,
  children,
  ...p
}: React.InputHTMLAttributes<HTMLInputElement> & { id: string; children: React.ReactNode }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 text-[0.95rem] text-ink-500">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded border-ink-300 accent-primary-600"
        {...p}
      />
      <span>{children}</span>
    </label>
  );
}

/** Ícone oficial monocromático do Facebook ("f"), em currentColor. */
function FacebookMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path d="M24 12.07C24 5.41 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.04V9.41c0-3.02 1.8-4.7 4.54-4.7 1.31 0 2.68.24 2.68.24v2.97h-1.5c-1.5 0-1.96.93-1.96 1.89v2.26h3.32l-.53 3.5h-2.8V24C19.62 23.1 24 18.1 24 12.07" />
    </svg>
  );
}

/**
 * Entrar com Google / Facebook. A autenticação social da plataforma ainda não está configurada nesta instalação:
 * os botões ficam visíveis (como na versão anterior) mas desactivados e com o motivo — nunca simulam um início
 * de sessão. Não confundir com a ligação de activos publicitários (Meta Business Login em "Vincular contas").
 */
export function SocialAuth({ label }: { label: string }) {
  const reason =
    'Ainda não disponível: a autenticação com Google e Facebook não está configurada nesta instalação.';
  return (
    <div className="mt-7">
      <div className="flex items-center gap-4" role="separator" aria-label={label}>
        <span className="h-px flex-1 bg-ink-200" />
        <span className="text-xs font-bold uppercase tracking-[0.08em] text-ink-400">{label}</span>
        <span className="h-px flex-1 bg-ink-200" />
      </div>
      <div className="mt-6 grid grid-cols-2 gap-4">
        {[
          { name: 'Google', icon: null },
          { name: 'Facebook', icon: <FacebookMark className="h-5 w-5 text-primary-600" /> },
        ].map((p) => (
          <button
            key={p.name}
            type="button"
            disabled
            aria-describedby="social-auth-reason"
            title={reason}
            className="flex h-14 items-center justify-center gap-3 rounded-xl border border-ink-200 bg-white text-[1.05rem] font-semibold text-ink-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {p.icon}
            {p.name}
          </button>
        ))}
      </div>
      <p id="social-auth-reason" className="mt-3 text-center text-xs text-ink-500">
        {reason}
      </p>
    </div>
  );
}
