import {
  BarChart3,
  Bell,
  Building2,
  CreditCard,
  House,
  Images,
  LifeBuoy,
  Link2,
  Megaphone,
  MessageCircle,
  PlusCircle,
  Settings,
  Sparkles,
  Store,
  Users,
  Wallet,
} from 'lucide-react';
import type { NavItem } from './shell';

/** Ordem e nomes da versão anterior, com os módulos novos da PM2.0 a seguir (nenhum módulo removido). */
export const CLIENT_NAV: NavItem[] = [
  { href: '/app', label: 'Dashboard', icon: House, exact: true },
  { href: '/app/campanhas/nova', label: 'Criar Nova Campanha', icon: PlusCircle },
  { href: '/app/campanhas', label: 'Campanhas', icon: Megaphone, exact: true },
  { href: '/app/criativos-ia', label: 'Gerar Criativos', icon: Sparkles },
  { href: '/app/criativos', label: 'Biblioteca de Criativos', icon: Images },
  { href: '/app/leads', label: 'Mensagens', icon: MessageCircle },
  { href: '/app/relatorios', label: 'Relatórios', icon: BarChart3 },
  { href: '/app/contas', label: 'Vincular Contas', icon: Link2 },
  { href: '/app/carteira', label: 'Carteira', icon: Wallet },
  // Os planos comerciais ainda não foram publicados pela Puro Marketing (pagamento por campanha).
  { href: '/app/planos', label: 'Planos', icon: CreditCard, tag: 'Inactivo', muted: true },
  { href: '/app/suporte', label: 'Suporte', icon: LifeBuoy },
  { href: '/app/perfil', label: 'Perfil do Negócio', icon: Store, group: 'Conta' },
  { href: '/app/empresas', label: 'Empresas', icon: Building2, group: 'Conta' },
  { href: '/app/equipa', label: 'Equipa', icon: Users, group: 'Conta' },
  { href: '/app/notificacoes', label: 'Notificações', icon: Bell, group: 'Conta', counter: 'notifications' },
  { href: '/app/definicoes', label: 'Definições', icon: Settings, group: 'Conta' },
];
