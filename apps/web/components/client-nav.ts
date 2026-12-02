import { BarChart3, Bell, CreditCard, FolderOpen, Gauge, HelpCircle, Link2, Megaphone, MessagesSquare, Package, PlusCircle, Settings, Sparkles, Store, Users } from 'lucide-react';
import type { NavItem } from './shell';

export const CLIENT_NAV: NavItem[] = [
  { href: '/app', label: 'Dashboard', icon: Gauge, exact: true },
  { href: '/app/campanhas/nova', label: 'Criar campanha', icon: PlusCircle },
  { href: '/app/campanhas', label: 'Minhas campanhas', icon: Megaphone, exact: true },
  { href: '/app/contas', label: 'Vincular contas', icon: Link2 },
  { href: '/app/criativos', label: 'Biblioteca de criativos', icon: FolderOpen },
  { href: '/app/criativos-ia', label: 'Criativos IA', icon: Sparkles },
  { href: '/app/carteira', label: 'Carteira', icon: CreditCard },
  { href: '/app/relatorios', label: 'Relatórios', icon: BarChart3 },
  { href: '/app/leads', label: 'Leads e mensagens', icon: MessagesSquare },
  { href: '/app/planos', label: 'Planos', icon: Package },
  { href: '/app/perfil', label: 'Perfil do negócio', icon: Store },
  { href: '/app/equipa', label: 'Equipa', icon: Users },
  { href: '/app/notificacoes', label: 'Notificações', icon: Bell },
  { href: '/app/definicoes', label: 'Definições', icon: Settings },
  { href: '/app/suporte', label: 'Suporte', icon: HelpCircle },
];
