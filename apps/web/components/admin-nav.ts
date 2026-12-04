import {
  Activity,
  Building2,
  ClipboardCheck,
  House,
  Landmark,
  LifeBuoy,
  Plug,
  ScrollText,
  Target,
  Users,
  Wallet,
} from 'lucide-react';
import type { NavItem } from './shell';

export const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'Indicadores', icon: House, exact: true },
  { href: '/admin/campanhas', label: 'Fila de campanhas', icon: ClipboardCheck },
  { href: '/admin/contas', label: 'Contas publicitárias', icon: Landmark },
  { href: '/admin/organizacoes', label: 'Negócios', icon: Building2 },
  { href: '/admin/financeiro', label: 'Financeiro', icon: Wallet },
  { href: '/admin/publicos', label: 'Públicos', icon: Target },
  { href: '/admin/integracoes', label: 'Integrações e interruptores', icon: Plug },
  { href: '/admin/utilizadores', label: 'Utilizadores e papéis', icon: Users, group: 'Controlo' },
  { href: '/admin/jobs', label: 'Filas e intervenções', icon: Activity, group: 'Controlo' },
  { href: '/admin/suporte', label: 'Suporte', icon: LifeBuoy, group: 'Controlo' },
  { href: '/admin/auditoria', label: 'Auditoria', icon: ScrollText, group: 'Controlo' },
];
