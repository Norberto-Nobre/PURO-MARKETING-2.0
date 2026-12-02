import Link from 'next/link';
import { CheckCircle2, CreditCard, Megaphone, ShieldCheck, Sparkles, MessageCircle } from 'lucide-react';
import { Wordmark } from '@/components/ui';

export default function Landing() {
  return (
    <div className="min-h-screen bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <Wordmark className="text-xl" />
        <nav className="flex items-center gap-2 text-sm">
          <Link href="/entrar" className="rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-100">
            Entrar
          </Link>
          <Link
            href="/registar"
            className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
          >
            Criar conta
          </Link>
        </nav>
      </header>
      <main id="conteudo">
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2 lg:py-20">
          <div>
            <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
              <Sparkles className="h-3.5 w-3.5" /> Puro Marketing · Angola
            </p>
            <h1 className="text-4xl font-bold leading-tight tracking-tight text-slate-900 sm:text-5xl">
              Publicidade nas redes sociais em apenas dois passos.
            </h1>
            <p className="mt-4 text-lg leading-relaxed text-slate-600">
              Escolha o anúncio, defina o investimento em kwanzas e envie. A equipa da Puro Marketing avalia
              cada campanha antes de a publicar nas contas publicitárias geridas pela agência.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/registar"
                className="rounded-lg bg-brand-600 px-6 py-3 font-semibold text-white hover:bg-brand-700"
              >
                Começar agora
              </Link>
              <Link
                href="/entrar"
                className="rounded-lg border border-slate-200 px-6 py-3 font-semibold text-slate-800 hover:bg-slate-50"
              >
                Já tenho conta
              </Link>
            </div>
            <ul className="mt-8 space-y-2 text-sm text-slate-600">
              {[
                'Pagamento em Kz (Multicaixa Express, referência, Unitel Money — conforme activação)',
                'Sem palavras-passe das redes sociais: autorização oficial',
                'Aprovação humana antes de qualquer publicação',
              ].map((t) => (
                <li key={t} className="flex gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-surface p-6 shadow-card">
            <ol className="space-y-4">
              {[
                {
                  i: Megaphone,
                  t: '1. O seu anúncio',
                  d: 'Plataforma, objectivo em linguagem simples, criativo e texto.',
                },
                {
                  i: CreditCard,
                  t: '2. Investimento e pagamento',
                  d: 'Datas, local de divulgação, valor diário e total transparente.',
                },
                {
                  i: ShieldCheck,
                  t: 'Revisão Puro Marketing',
                  d: 'Avaliamos e só depois enviamos à plataforma, que faz a sua própria análise.',
                },
                {
                  i: MessageCircle,
                  t: 'Resultados',
                  d: 'Acompanhe estado, gasto, cliques e conversas reais por plataforma.',
                },
              ].map((s) => (
                <li key={s.t} className="flex gap-3 rounded-xl bg-white p-4 shadow-card">
                  <s.i className="h-6 w-6 shrink-0 text-brand-600" />
                  <div>
                    <p className="font-semibold text-slate-900">{s.t}</p>
                    <p className="text-sm text-slate-600">{s.d}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>
      <footer className="border-t py-6 text-center text-xs text-slate-500">
        © Puro Marketing · PM2.0 —{' '}
        <Link href="/privacidade" className="underline">
          Privacidade
        </Link>{' '}
        ·{' '}
        <Link href="/termos" className="underline">
          Termos
        </Link>
      </footer>
    </div>
  );
}
