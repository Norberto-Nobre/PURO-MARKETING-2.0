import Link from 'next/link';
export const metadata = { title: 'Termos' };
export default function Termos() {
  return (
    <main id="conteudo" className="mx-auto max-w-3xl px-4 py-10 text-slate-700">
      <h1 className="text-2xl font-semibold text-slate-900">
        Termos de serviço (rascunho para validação jurídica)
      </h1>
      <ul className="mt-4 list-disc space-y-2 pl-6 text-sm">
        <li>
          A carteira PM2.0 é crédito pré-pago para serviços publicitários da Puro Marketing; não é conta
          bancária e não permite transferências entre clientes.
        </li>
        <li>
          O pagamento não publica automaticamente: cada campanha é avaliada pela Puro Marketing e, depois,
          pela plataforma externa.
        </li>
        <li>
          O valor diário é um orçamento médio. As plataformas não garantem consumo exacto; valores não
          consumidos são libertados após reconciliação.
        </li>
        <li>A taxa de serviço PM2.0 e impostos aplicáveis são apresentados antes do pagamento.</li>
        <li>
          O cliente garante que tem direitos sobre os conteúdos e que cumpre as políticas das plataformas.
        </li>
      </ul>
      <p className="mt-6">
        <Link href="/" className="text-brand-600 underline">
          Voltar
        </Link>
      </p>
    </main>
  );
}
