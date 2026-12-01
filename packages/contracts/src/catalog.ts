import { GeoMode, Objective, RegulatedCategory } from './enums';

export interface BusinessTypeTemplate {
  slug: string;
  name: string;
  category: string;
  aliases: string[];
  objectives: Objective[];
  recommendedObjective: Objective;
  intent: string;
  geo: { mode: GeoMode; radiusKm?: number };
  formats: ('IMAGE' | 'VIDEO' | 'CAROUSEL')[];
  regulated: RegulatedCategory;
  recommendations: string[];
}

type T = Omit<BusinessTypeTemplate, 'formats' | 'recommendations' | 'regulated'> &
  Partial<Pick<BusinessTypeTemplate, 'formats' | 'recommendations' | 'regulated'>>;

const local = (radiusKm = 5) => ({ mode: 'NEARBY' as const, radiusKm });
const prov = { mode: 'PROVINCE' as const };
const country = { mode: 'COUNTRY' as const };
const M: Objective[] = ['MESSAGES', 'AWARENESS', 'TRAFFIC'];

const raw: T[] = [
  { slug: 'restaurante', name: 'Restaurante', category: 'Alimentação', aliases: ['restaurant', 'churrasqueira', 'marisqueira'], objectives: [...M, 'VIDEO_VIEWS'], recommendedObjective: 'MESSAGES', intent: 'Reservas e encomendas por mensagem', geo: local(5) },
  { slug: 'supermercado', name: 'Supermercado', category: 'Alimentação', aliases: ['mercearia', 'minimercado', 'cash and carry'], objectives: ['AWARENESS', 'MESSAGES', 'TRAFFIC'], recommendedObjective: 'AWARENESS', intent: 'Promoções e visitas à loja', geo: local(8) },
  { slug: 'pastelaria', name: 'Pastelaria', category: 'Alimentação', aliases: ['bolos', 'doçaria'], objectives: M, recommendedObjective: 'MESSAGES', intent: 'Encomendas de bolos e doces', geo: local(5) },
  { slug: 'padaria', name: 'Padaria', category: 'Alimentação', aliases: ['panificadora'], objectives: M, recommendedObjective: 'AWARENESS', intent: 'Clientes de proximidade', geo: local(3) },
  { slug: 'cafe', name: 'Café', category: 'Alimentação', aliases: ['cafetaria', 'snack-bar', 'coffee'], objectives: M, recommendedObjective: 'AWARENESS', intent: 'Visitas e fidelização', geo: local(3) },
  { slug: 'catering', name: 'Catering', category: 'Alimentação', aliases: ['buffet', 'serviço de festas'], objectives: ['MESSAGES', 'LEADS', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de orçamento para eventos', geo: prov },
  { slug: 'take-away', name: 'Take-away', category: 'Alimentação', aliases: ['takeaway', 'entregas comida', 'delivery'], objectives: M, recommendedObjective: 'MESSAGES', intent: 'Pedidos por WhatsApp', geo: local(6) },
  { slug: 'loja-roupa', name: 'Loja de roupa', category: 'Moda', aliases: ['boutique', 'vestuário', 'moda'], objectives: ['MESSAGES', 'SALES', 'AWARENESS', 'TRAFFIC'], recommendedObjective: 'MESSAGES', intent: 'Vendas por mensagem e visitas', geo: prov, formats: ['IMAGE', 'VIDEO', 'CAROUSEL'] },
  { slug: 'calcado', name: 'Calçado', category: 'Moda', aliases: ['sapataria', 'sapatos', 'ténis'], objectives: ['MESSAGES', 'SALES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Vendas por mensagem', geo: prov, formats: ['IMAGE', 'VIDEO', 'CAROUSEL'] },
  { slug: 'acessorios', name: 'Acessórios', category: 'Moda', aliases: ['bijuteria', 'relógios', 'malas'], objectives: ['MESSAGES', 'SALES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Vendas por mensagem', geo: prov },
  { slug: 'perfumaria', name: 'Perfumaria', category: 'Beleza', aliases: ['perfumes'], objectives: ['MESSAGES', 'SALES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Vendas e encomendas', geo: prov },
  { slug: 'salao-beleza', name: 'Salão de beleza', category: 'Beleza', aliases: ['cabeleireiro', 'manicure', 'estética'], objectives: M, recommendedObjective: 'MESSAGES', intent: 'Marcações por mensagem', geo: local(5) },
  { slug: 'barbearia', name: 'Barbearia', category: 'Beleza', aliases: ['barbeiro'], objectives: M, recommendedObjective: 'MESSAGES', intent: 'Marcações por mensagem', geo: local(4) },
  { slug: 'cosmeticos', name: 'Cosméticos', category: 'Beleza', aliases: ['maquilhagem', 'skincare'], objectives: ['MESSAGES', 'SALES', 'AWARENESS', 'VIDEO_VIEWS'], recommendedObjective: 'MESSAGES', intent: 'Vendas de produtos', geo: country },
  { slug: 'spa', name: 'Spa', category: 'Beleza', aliases: ['massagens', 'bem-estar'], objectives: M, recommendedObjective: 'MESSAGES', intent: 'Marcações', geo: local(8) },
  { slug: 'ginasio', name: 'Ginásio', category: 'Desporto', aliases: ['academia', 'fitness', 'crossfit'], objectives: ['MESSAGES', 'LEADS', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Inscrições', geo: local(5) },
  { slug: 'clinica', name: 'Clínica', category: 'Saúde', aliases: ['clínica médica', 'consultório', 'centro médico'], objectives: ['MESSAGES', 'AWARENESS', 'TRAFFIC'], recommendedObjective: 'MESSAGES', intent: 'Marcação de consultas', geo: local(10), regulated: 'HEALTH' },
  { slug: 'farmacia', name: 'Farmácia', category: 'Saúde', aliases: ['parafarmácia'], objectives: ['AWARENESS', 'MESSAGES'], recommendedObjective: 'AWARENESS', intent: 'Proximidade e serviços', geo: local(5), regulated: 'HEALTH' },
  { slug: 'dentista', name: 'Dentista', category: 'Saúde', aliases: ['clínica dentária', 'medicina dentária'], objectives: ['MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Marcações', geo: local(10), regulated: 'HEALTH' },
  { slug: 'optica', name: 'Óptica', category: 'Saúde', aliases: ['óculos', 'optometria'], objectives: ['MESSAGES', 'AWARENESS', 'TRAFFIC'], recommendedObjective: 'MESSAGES', intent: 'Consultas e vendas', geo: local(8), regulated: 'HEALTH' },
  { slug: 'imobiliaria', name: 'Imobiliária', category: 'Imobiliário', aliases: ['mediação imobiliária', 'arrendamento', 'venda de casas'], objectives: ['MESSAGES', 'LEADS', 'TRAFFIC'], recommendedObjective: 'LEADS', intent: 'Contactos de interessados', geo: prov, regulated: 'HOUSING', formats: ['IMAGE', 'VIDEO', 'CAROUSEL'] },
  { slug: 'condominio', name: 'Condomínio', category: 'Imobiliário', aliases: ['urbanização', 'gestão de condomínios'], objectives: ['LEADS', 'MESSAGES', 'AWARENESS'], recommendedObjective: 'LEADS', intent: 'Interessados em habitação', geo: prov, regulated: 'HOUSING' },
  { slug: 'construcao', name: 'Construção', category: 'Construção', aliases: ['construtora', 'obras', 'empreiteiro'], objectives: ['LEADS', 'MESSAGES', 'AWARENESS'], recommendedObjective: 'LEADS', intent: 'Pedidos de orçamento', geo: prov },
  { slug: 'arquitectura', name: 'Arquitectura', category: 'Construção', aliases: ['arquitecto', 'design de interiores'], objectives: ['LEADS', 'MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de projecto', geo: prov },
  { slug: 'moveis', name: 'Móveis', category: 'Casa', aliases: ['mobiliário', 'marcenaria'], objectives: ['MESSAGES', 'SALES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Vendas por mensagem', geo: prov, formats: ['IMAGE', 'VIDEO', 'CAROUSEL'] },
  { slug: 'decoracao', name: 'Decoração', category: 'Casa', aliases: ['decor', 'artigos para o lar'], objectives: ['MESSAGES', 'SALES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Vendas por mensagem', geo: prov },
  { slug: 'escola', name: 'Escola', category: 'Educação', aliases: ['colégio', 'ensino primário', 'ensino secundário'], objectives: ['LEADS', 'MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Matrículas', geo: local(10) },
  { slug: 'pre-escolar', name: 'Pré-escolar', category: 'Educação', aliases: ['creche', 'jardim de infância', 'infantário'], objectives: ['MESSAGES', 'LEADS', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Matrículas', geo: local(6) },
  { slug: 'universidade', name: 'Universidade', category: 'Educação', aliases: ['instituto superior', 'faculdade'], objectives: ['LEADS', 'TRAFFIC', 'AWARENESS'], recommendedObjective: 'LEADS', intent: 'Candidaturas', geo: country },
  { slug: 'centro-formacao', name: 'Centro de formação', category: 'Educação', aliases: ['cursos profissionais', 'formação'], objectives: ['LEADS', 'MESSAGES', 'TRAFFIC'], recommendedObjective: 'MESSAGES', intent: 'Inscrições em cursos', geo: prov },
  { slug: 'explicacoes', name: 'Explicações', category: 'Educação', aliases: ['explicador', 'centro de estudos'], objectives: ['MESSAGES', 'LEADS'], recommendedObjective: 'MESSAGES', intent: 'Inscrições', geo: local(6) },
  { slug: 'escola-conducao', name: 'Escola de condução', category: 'Educação', aliases: ['auto-escola', 'carta de condução'], objectives: ['MESSAGES', 'LEADS'], recommendedObjective: 'MESSAGES', intent: 'Inscrições', geo: local(10) },
  { slug: 'informatica', name: 'Informática', category: 'Tecnologia', aliases: ['loja de informática', 'computadores'], objectives: ['MESSAGES', 'SALES', 'TRAFFIC'], recommendedObjective: 'MESSAGES', intent: 'Vendas e assistência', geo: prov },
  { slug: 'reparacao-telefones', name: 'Reparação de telefones', category: 'Tecnologia', aliases: ['assistência técnica', 'telemóveis'], objectives: ['MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de reparação', geo: local(6) },
  { slug: 'telecomunicacoes', name: 'Telecomunicações', category: 'Tecnologia', aliases: ['internet', 'operadora'], objectives: ['LEADS', 'TRAFFIC', 'AWARENESS'], recommendedObjective: 'LEADS', intent: 'Subscrições', geo: country },
  { slug: 'software', name: 'Software', category: 'Tecnologia', aliases: ['desenvolvimento', 'saas', 'apps'], objectives: ['LEADS', 'TRAFFIC', 'APP_PROMOTION'], recommendedObjective: 'LEADS', intent: 'Demonstrações e contactos', geo: country },
  { slug: 'comercio-electronico', name: 'Comércio electrónico', category: 'Comércio', aliases: ['loja online', 'e-commerce'], objectives: ['SALES', 'TRAFFIC', 'MESSAGES'], recommendedObjective: 'TRAFFIC', intent: 'Visitas e compras online', geo: country, formats: ['IMAGE', 'VIDEO', 'CAROUSEL'] },
  { slug: 'alojamento-web', name: 'Alojamento web', category: 'Tecnologia', aliases: ['hosting', 'domínios'], objectives: ['TRAFFIC', 'LEADS'], recommendedObjective: 'TRAFFIC', intent: 'Subscrições online', geo: country },
  { slug: 'oficina', name: 'Oficina', category: 'Automóvel', aliases: ['mecânico', 'oficina auto'], objectives: ['MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Marcações de serviço', geo: local(10) },
  { slug: 'stand-automovel', name: 'Stand automóvel', category: 'Automóvel', aliases: ['venda de carros', 'concessionário'], objectives: ['LEADS', 'MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Contactos de compradores', geo: prov, formats: ['IMAGE', 'VIDEO', 'CAROUSEL'], regulated: 'NONE' },
  { slug: 'pecas-auto', name: 'Peças auto', category: 'Automóvel', aliases: ['autopeças', 'acessórios auto'], objectives: ['MESSAGES', 'SALES'], recommendedObjective: 'MESSAGES', intent: 'Vendas por mensagem', geo: prov },
  { slug: 'lavagem-auto', name: 'Lavagem auto', category: 'Automóvel', aliases: ['car wash', 'lavandaria auto'], objectives: M, recommendedObjective: 'AWARENESS', intent: 'Visitas', geo: local(5) },
  { slug: 'hotel', name: 'Hotel', category: 'Turismo', aliases: ['hotelaria', 'resort'], objectives: ['MESSAGES', 'TRAFFIC', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Reservas', geo: country },
  { slug: 'alojamento-local', name: 'Alojamento local', category: 'Turismo', aliases: ['guest house', 'apartamentos turísticos', 'hospedaria'], objectives: ['MESSAGES', 'TRAFFIC'], recommendedObjective: 'MESSAGES', intent: 'Reservas', geo: country },
  { slug: 'agencia-viagens', name: 'Agência de viagens', category: 'Turismo', aliases: ['viagens', 'turismo', 'bilhetes de avião'], objectives: ['MESSAGES', 'LEADS', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de pacotes', geo: country },
  { slug: 'transportes', name: 'Transportes', category: 'Mobilidade', aliases: ['táxi', 'transporte de passageiros', 'rent-a-car'], objectives: ['MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Reservas', geo: prov },
  { slug: 'logistica', name: 'Logística', category: 'Mobilidade', aliases: ['entregas', 'transitário', 'courier'], objectives: ['LEADS', 'MESSAGES'], recommendedObjective: 'LEADS', intent: 'Clientes empresariais', geo: country },
  { slug: 'eventos', name: 'Eventos', category: 'Entretenimento', aliases: ['organização de eventos', 'casamentos', 'salão de festas'], objectives: ['MESSAGES', 'AWARENESS', 'VIDEO_VIEWS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de orçamento', geo: prov },
  { slug: 'fotografia', name: 'Fotografia', category: 'Criativos', aliases: ['fotógrafo', 'estúdio fotográfico'], objectives: ['MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Marcações de sessões', geo: prov },
  { slug: 'audiovisual', name: 'Audiovisual', category: 'Criativos', aliases: ['produtora', 'vídeo'], objectives: ['MESSAGES', 'VIDEO_VIEWS', 'LEADS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de produção', geo: country },
  { slug: 'musica', name: 'Música', category: 'Entretenimento', aliases: ['artista', 'banda', 'dj'], objectives: ['VIDEO_VIEWS', 'AWARENESS', 'TRAFFIC'], recommendedObjective: 'VIDEO_VIEWS', intent: 'Audiência e lançamentos', geo: country },
  { slug: 'cinema', name: 'Cinema', category: 'Entretenimento', aliases: ['sala de cinema', 'filmes'], objectives: ['AWARENESS', 'TRAFFIC', 'VIDEO_VIEWS'], recommendedObjective: 'AWARENESS', intent: 'Bilheteira', geo: local(15) },
  { slug: 'consultoria', name: 'Consultoria', category: 'Serviços profissionais', aliases: ['consultor', 'gestão'], objectives: ['LEADS', 'MESSAGES', 'TRAFFIC'], recommendedObjective: 'LEADS', intent: 'Contactos empresariais', geo: country },
  { slug: 'contabilidade', name: 'Contabilidade', category: 'Serviços profissionais', aliases: ['contabilista', 'fiscalidade'], objectives: ['LEADS', 'MESSAGES'], recommendedObjective: 'MESSAGES', intent: 'Clientes empresariais', geo: prov },
  { slug: 'advocacia', name: 'Advocacia', category: 'Serviços profissionais', aliases: ['advogado', 'escritório de advogados', 'jurídico'], objectives: ['LEADS', 'MESSAGES'], recommendedObjective: 'MESSAGES', intent: 'Consultas jurídicas', geo: prov },
  { slug: 'seguros', name: 'Seguros', category: 'Serviços financeiros', aliases: ['seguradora', 'mediador de seguros'], objectives: ['LEADS', 'MESSAGES'], recommendedObjective: 'LEADS', intent: 'Pedidos de simulação', geo: country, regulated: 'FINANCIAL_PRODUCTS' },
  { slug: 'grafica', name: 'Gráfica', category: 'Serviços', aliases: ['impressão', 'serigrafia', 'brindes'], objectives: ['MESSAGES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de orçamento', geo: prov },
  { slug: 'jardinagem', name: 'Jardinagem', category: 'Serviços', aliases: ['paisagismo', 'jardineiro'], objectives: ['MESSAGES', 'LEADS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de serviço', geo: local(15) },
  { slug: 'limpeza', name: 'Limpeza', category: 'Serviços', aliases: ['higienização', 'limpezas domésticas'], objectives: ['MESSAGES', 'LEADS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de serviço', geo: local(15) },
  { slug: 'seguranca', name: 'Segurança', category: 'Serviços', aliases: ['segurança privada', 'videovigilância', 'alarmes'], objectives: ['LEADS', 'MESSAGES'], recommendedObjective: 'LEADS', intent: 'Clientes empresariais', geo: prov },
  { slug: 'artesanato', name: 'Artesanato', category: 'Comércio', aliases: ['artesão', 'arte africana'], objectives: ['MESSAGES', 'SALES', 'AWARENESS'], recommendedObjective: 'MESSAGES', intent: 'Vendas por mensagem', geo: country },
  { slug: 'servicos-domesticos', name: 'Serviços domésticos', category: 'Serviços', aliases: ['empregada doméstica', 'babysitter', 'canalizador', 'electricista'], objectives: ['MESSAGES', 'LEADS'], recommendedObjective: 'MESSAGES', intent: 'Pedidos de serviço', geo: local(10) },
];

export const BUSINESS_CATALOG: BusinessTypeTemplate[] = raw.map((t) => ({
  formats: ['IMAGE', 'VIDEO'],
  regulated: 'NONE',
  recommendations: [
    `Mostre o produto ou serviço real; evite texto excessivo na imagem.`,
    t.recommendedObjective === 'MESSAGES'
      ? 'Use um WhatsApp Business verificado e responda rapidamente às conversas.'
      : 'Inclua uma chamada para acção clara.',
  ],
  ...t,
}));

export const OTHER_BUSINESS_SLUG = 'outro';

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

/** Pesquisa tipos de negócio por nome/alias (sem acentos). */
export function searchBusinessTypes(q: string, catalog = BUSINESS_CATALOG, limit = 10): BusinessTypeTemplate[] {
  const n = normalize(q);
  if (!n) return catalog.slice(0, limit);
  const scored = catalog
    .map((t) => {
      const names = [t.name, ...t.aliases].map(normalize);
      let score = 0;
      for (const name of names) {
        if (name === n) score = Math.max(score, 100);
        else if (name.startsWith(n)) score = Math.max(score, 60);
        else if (name.includes(n)) score = Math.max(score, 30);
      }
      if (normalize(t.category).includes(n)) score = Math.max(score, 10);
      return { t, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.t);
}

/** Sugestão para a categoria "Outro": melhor correspondência por palavras do texto livre. */
export function suggestForOther(text: string, catalog = BUSINESS_CATALOG): BusinessTypeTemplate | undefined {
  const words = normalize(text).split(/\s+/).filter((w) => w.length >= 4);
  for (const w of words) {
    const r = searchBusinessTypes(w, catalog, 1);
    if (r.length) return r[0];
  }
  return undefined;
}
