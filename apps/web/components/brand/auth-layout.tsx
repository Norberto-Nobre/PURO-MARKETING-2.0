import Link from 'next/link';
import { BrandLogo } from './brand-logo';
import { AuthVideoBackground } from './auth-video-background';

/**
 * Composição das telas de autenticação da versão anterior: vídeo em ecrã inteiro com sobreposição azul,
 * logótipo branco no canto superior esquerdo, texto institucional à esquerda e cartão branco à direita.
 */
export function AuthLayout({
  headline,
  description,
  children,
  align = 'center',
}: {
  headline: React.ReactNode;
  description: React.ReactNode;
  children: React.ReactNode;
  /** `start`: cartão alto (registo) alinhado ao topo, com scroll vertical. */
  align?: 'center' | 'start';
}) {
  return (
    <div className="relative isolate min-h-screen overflow-x-hidden">
      <AuthVideoBackground />
      <div className="flex min-h-screen w-full flex-col px-4 py-6 sm:px-8 lg:pl-[9.4%] lg:pr-[8%] xl:pr-[12.6%]">
        <header className="lg:absolute lg:left-[10.2%] lg:top-[15.5%]">
          <Link href="/" aria-label="Puro Marketing 2.0 — início" className="inline-block">
            <BrandLogo variant="white" height={56} priority />
          </Link>
        </header>
        <div
          className={
            'flex flex-1 flex-col gap-8 py-8 lg:flex-row lg:justify-between lg:gap-12 lg:py-10 ' +
            (align === 'center' ? 'lg:items-center' : 'lg:items-start')
          }
        >
          <section className="max-w-[660px] text-white lg:self-center lg:pt-16">
            <h2 className="text-[2.1rem] font-extrabold leading-[1.03] tracking-[-0.045em] sm:text-5xl lg:text-[3.3rem] xl:text-[3.55rem]">
              {headline}
            </h2>
            <p className="mt-4 max-w-[30rem] text-base leading-relaxed text-white/85 sm:text-xl lg:text-[1.35rem]">
              {description}
            </p>
          </section>
          <main
            id="conteudo"
            className="w-full rounded-4xl bg-white p-6 shadow-auth sm:p-10 lg:max-w-[575px] lg:shrink-0 lg:p-[3.1rem]"
          >
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}

/** Cabeçalho do cartão: título à esquerda e ligação secundária à direita (como na referência). */
export function AuthCardHeader({ title, link }: { title: string; link: { href: string; label: string } }) {
  return (
    <div className="mb-8 flex flex-wrap items-baseline justify-between gap-3">
      <h1 className="text-[1.9rem] font-bold leading-tight tracking-[-0.02em] text-ink-900">{title}</h1>
      <Link
        href={link.href}
        className="text-[1.05rem] font-semibold text-primary-600 hover:underline focus-visible:underline"
      >
        {link.label}
      </Link>
    </div>
  );
}
