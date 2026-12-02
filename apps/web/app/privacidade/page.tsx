import Link from 'next/link';
export const metadata = { title: 'Privacidade' };
export default function Privacidade() {
  return (
    <main id="conteudo" className="prose mx-auto max-w-3xl px-4 py-10 text-slate-700">
      <h1 className="text-2xl font-semibold text-slate-900">
        Política de privacidade (rascunho para validação jurídica)
      </h1>
      <p className="mt-4 text-sm text-amber-700">
        Documento provisório. Deve ser revisto por jurista à luz da Lei n.º 22/11 de Protecção de Dados
        Pessoais de Angola e das orientações da APD antes do lançamento.
      </p>
      <ul className="mt-4 list-disc space-y-2 pl-6 text-sm">
        <li>Responsável: Puro Marketing (dados de contacto a completar).</li>
        <li>
          Dados tratados: identificação e contacto do utilizador, dados da empresa, criativos carregados,
          dados de pagamento estritamente necessários (sem dados de cartões), métricas de campanhas.
        </li>
        <li>
          Finalidades: prestação do serviço de publicidade, faturação, prevenção de fraude, cumprimento legal.
        </li>
        <li>
          Partilha: plataformas publicitárias (Meta e outras quando activadas) e prestador de pagamentos
          (AppyPay), apenas no necessário.
        </li>
        <li>Não usamos dados sensíveis para segmentação. Tokens de acesso são cifrados.</li>
        <li>
          Direitos: acesso, rectificação, exportação e eliminação — através do suporte. Registos financeiros e
          de auditoria são retidos pelo período legal.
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
