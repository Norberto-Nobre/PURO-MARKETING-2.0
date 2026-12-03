import { CampaignStatus } from './enums';

export type Actor = 'CLIENT' | 'ADMIN' | 'SYSTEM' | 'WORKER';

/** Transições permitidas da campanha (estado interno). Estados externos da plataforma são guardados à parte. */
export const CampaignTransitions: Record<CampaignStatus, Partial<Record<CampaignStatus, Actor[]>>> = {
  RASCUNHO: { AGUARDANDO_PAGAMENTO: ['CLIENT'], AGUARDANDO_APROVACAO: ['SYSTEM'], CANCELADA: ['CLIENT'] },
  AGUARDANDO_PAGAMENTO: {
    AGUARDANDO_APROVACAO: ['SYSTEM'],
    RASCUNHO: ['CLIENT', 'SYSTEM'],
    CANCELADA: ['CLIENT', 'ADMIN', 'SYSTEM'],
  },
  AGUARDANDO_APROVACAO: {
    APROVADA: ['ADMIN'],
    ALTERACOES_SOLICITADAS: ['ADMIN'],
    REJEITADA_INTERNA: ['ADMIN'],
    CANCELADA: ['ADMIN', 'CLIENT'],
  },
  ALTERACOES_SOLICITADAS: { AGUARDANDO_APROVACAO: ['CLIENT'], CANCELADA: ['CLIENT', 'ADMIN'] },
  APROVADA: {
    EM_PUBLICACAO: ['WORKER'],
    AGUARDANDO_APROVACAO: ['SYSTEM'],
    CANCELADA: ['ADMIN'],
    ERRO_PUBLICACAO: ['WORKER'],
  },
  EM_PUBLICACAO: {
    EM_ANALISE_EXTERNA: ['WORKER'],
    AGENDADA: ['WORKER'],
    ACTIVA: ['WORKER'],
    PAUSADA: ['WORKER'],
    ERRO_PUBLICACAO: ['WORKER'],
  },
  EM_ANALISE_EXTERNA: {
    ACTIVA: ['WORKER'],
    AGENDADA: ['WORKER'],
    REJEITADA_EXTERNA: ['WORKER'],
    PAUSADA: ['ADMIN', 'CLIENT', 'WORKER'],
    CANCELADA: ['ADMIN'],
    // Período terminou ainda em análise: conclui sem veiculação (liquidação devolve segundo a política).
    CONCLUIDA: ['WORKER'],
  },
  AGENDADA: {
    ACTIVA: ['WORKER'],
    PAUSADA: ['ADMIN', 'CLIENT', 'WORKER'],
    CANCELADA: ['ADMIN'],
    CONCLUIDA: ['WORKER'],
    REJEITADA_EXTERNA: ['WORKER'],
  },
  ACTIVA: {
    PAUSADA: ['ADMIN', 'CLIENT', 'WORKER'],
    CONCLUIDA: ['WORKER'],
    REJEITADA_EXTERNA: ['WORKER'],
    EM_RECONCILIACAO: ['WORKER', 'ADMIN'],
    CANCELADA: ['ADMIN'],
  },
  PAUSADA: {
    ACTIVA: ['WORKER'],
    AGUARDANDO_APROVACAO: ['CLIENT'],
    CONCLUIDA: ['WORKER', 'ADMIN'],
    REJEITADA_EXTERNA: ['WORKER'],
    CANCELADA: ['ADMIN'],
    EM_RECONCILIACAO: ['WORKER', 'ADMIN'],
  },
  CONCLUIDA: { EM_RECONCILIACAO: ['WORKER', 'ADMIN'] },
  REJEITADA_INTERNA: {},
  REJEITADA_EXTERNA: { AGUARDANDO_APROVACAO: ['CLIENT'], EM_RECONCILIACAO: ['WORKER', 'ADMIN'] },
  CANCELADA: { EM_RECONCILIACAO: ['WORKER', 'ADMIN'] },
  ERRO_PUBLICACAO: { APROVADA: ['ADMIN'], CANCELADA: ['ADMIN'], EM_RECONCILIACAO: ['ADMIN'] },
  EM_RECONCILIACAO: { CONCLUIDA: ['WORKER', 'ADMIN'], CANCELADA: ['ADMIN'] },
};

export class InvalidTransitionError extends Error {
  constructor(from: string, to: string, actor: string) {
    super(`Transição inválida ${from} → ${to} por ${actor}`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(from: CampaignStatus, to: CampaignStatus, actor: Actor): boolean {
  return (CampaignTransitions[from]?.[to] ?? []).includes(actor);
}

export function assertTransition(from: CampaignStatus, to: CampaignStatus, actor: Actor): void {
  if (!canTransition(from, to, actor)) throw new InvalidTransitionError(from, to, actor);
}

/** Estados em que o cliente ainda pode editar o conteúdo sem nova aprovação. */
export const EDITABLE_STATUSES: CampaignStatus[] = ['RASCUNHO', 'ALTERACOES_SOLICITADAS'];
export const TERMINAL_STATUSES: CampaignStatus[] = ['CONCLUIDA', 'REJEITADA_INTERNA', 'CANCELADA'];
