export const STATUS_TONE: Record<string, 'gray' | 'blue' | 'amber' | 'green' | 'red' | 'indigo'> = {
  RASCUNHO: 'gray',
  AGUARDANDO_PAGAMENTO: 'amber',
  AGUARDANDO_APROVACAO: 'amber',
  ALTERACOES_SOLICITADAS: 'amber',
  APROVADA: 'indigo',
  EM_PUBLICACAO: 'blue',
  EM_ANALISE_EXTERNA: 'blue',
  AGENDADA: 'blue',
  ACTIVA: 'green',
  PAUSADA: 'gray',
  CONCLUIDA: 'green',
  REJEITADA_INTERNA: 'red',
  REJEITADA_EXTERNA: 'red',
  CANCELADA: 'gray',
  ERRO_PUBLICACAO: 'red',
  EM_RECONCILIACAO: 'indigo',
};
export const STATUS_LABEL: Record<string, string> = {
  RASCUNHO: 'Rascunho',
  AGUARDANDO_PAGAMENTO: 'A aguardar pagamento',
  AGUARDANDO_APROVACAO: 'A aguardar aprovação da Puro Marketing',
  ALTERACOES_SOLICITADAS: 'Alterações solicitadas',
  APROVADA: 'Aprovada pela Puro Marketing',
  EM_PUBLICACAO: 'Em publicação',
  EM_ANALISE_EXTERNA: 'Em análise pela plataforma',
  AGENDADA: 'Agendada',
  ACTIVA: 'Activa',
  PAUSADA: 'Pausada',
  CONCLUIDA: 'Concluída',
  REJEITADA_INTERNA: 'Rejeitada pela Puro Marketing',
  REJEITADA_EXTERNA: 'Rejeitada pela plataforma',
  CANCELADA: 'Cancelada',
  ERRO_PUBLICACAO: 'Erro de publicação',
  EM_RECONCILIACAO: 'Em reconciliação',
};
export const OBJECTIVE_LABEL: Record<string, string> = {
  MESSAGES: 'Receber mensagens',
  SALES: 'Vender mais',
  AWARENESS: 'Tornar o negócio conhecido',
  TRAFFIC: 'Receber visitas',
  LEADS: 'Conseguir clientes',
  VIDEO_VIEWS: 'Promover vídeo',
  APP_PROMOTION: 'Promover aplicação',
};
export const DESTINATION_LABEL: Record<string, string> = {
  WHATSAPP: 'Conversa no WhatsApp',
  WEBSITE: 'Website',
  LEAD_FORM: 'Formulário instantâneo',
  MESSENGER: 'Messenger',
  INSTAGRAM_DIRECT: 'Instagram Direct',
  NONE: 'Sem destino (notoriedade)',
  APP_STORE: 'Loja de aplicações',
};
export const INTEGRATION_LABEL: Record<
  string,
  { label: string; tone: 'green' | 'blue' | 'amber' | 'red' | 'gray' }
> = {
  IMPLEMENTADA_E_TESTADA_EM_SANDBOX: { label: 'Testada em sandbox', tone: 'green' },
  TESTADA_EM_MOCK: { label: 'Testada em mock (demonstração)', tone: 'blue' },
  CONFIGURADA_MAS_NAO_VERIFICADA: { label: 'Configurada, não verificada', tone: 'amber' },
  BLOQUEADA: { label: 'Bloqueada', tone: 'red' },
  NAO_DISPONIVEL: { label: 'Não disponível', tone: 'gray' },
};
