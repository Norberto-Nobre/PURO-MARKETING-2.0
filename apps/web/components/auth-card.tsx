import { AuthLayout } from '@/components/brand/auth-layout';

/**
 * Telas secundárias de autenticação (recuperar palavra-passe, verificar e-mail, convite) com a mesma
 * composição do login: vídeo, sobreposição azul, logótipo branco e cartão branco.
 */
export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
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
      <h1 className="text-[1.9rem] font-bold leading-tight tracking-[-0.02em] text-ink-900">{title}</h1>
      {subtitle && <p className="mt-2 text-[0.98rem] text-ink-500">{subtitle}</p>}
      <div className="mt-7">{children}</div>
      {footer && <div className="mt-6 text-center text-[0.95rem] text-ink-600">{footer}</div>}
    </AuthLayout>
  );
}
