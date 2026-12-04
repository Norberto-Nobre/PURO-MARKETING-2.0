'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  ChevronDown,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { cn, formatKz } from '@/lib/utils';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/api';
import { Alert, LoadingBlock } from '@/components/ui';
import { BrandLogo } from '@/components/brand/brand-logo';
import { HelpMenu, OnboardingTour } from '@/components/onboarding';

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  exact?: boolean;
  /** Etiqueta discreta à direita (ex.: "Inactivo"). */
  tag?: string;
  /** Item apresentado com menor destaque (módulo ainda não activo), mas navegável. */
  muted?: boolean;
  /** Grupo secundário (separador discreto). */
  group?: string;
  /** Contador real a mostrar (só quando existe). */
  counter?: 'notifications';
}

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'Proprietário',
  ADMIN: 'Administrador',
  COLLABORATOR: 'Colaborador',
};

function NavLinks({
  items,
  onNavigate,
  counters,
}: {
  items: NavItem[];
  onNavigate?: () => void;
  counters: Partial<Record<NonNullable<NavItem['counter']>, number>>;
}) {
  const path = usePathname();
  let lastGroup: string | undefined;
  return (
    <nav aria-label="Navegação principal" className="space-y-1">
      {items.map((it) => {
        const active = it.exact ? path === it.href : path === it.href || path.startsWith(it.href + '/');
        const count = it.counter ? counters[it.counter] : undefined;
        const sep = it.group !== lastGroup;
        lastGroup = it.group;
        return (
          <div key={it.href}>
            {sep && it.group && (
              <p className="mb-1 mt-5 border-t border-ink-100 px-4 pt-4 text-[0.7rem] font-bold uppercase tracking-[0.08em] text-ink-400">
                {it.group}
              </p>
            )}
            <Link
              href={it.href}
              onClick={onNavigate}
              data-tour={it.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'group flex min-h-[3.1rem] items-center gap-3.5 rounded-xl px-4 text-[1.02rem] font-medium transition-colors',
                active
                  ? 'bg-primary-50 font-semibold text-primary-600'
                  : it.muted
                    ? 'text-ink-400 hover:bg-ink-50'
                    : 'text-ink-700 hover:bg-primary-50/60 hover:text-primary-600',
              )}
            >
              <it.icon
                className={cn(
                  'h-[1.3rem] w-[1.3rem] shrink-0 stroke-[1.75]',
                  active
                    ? 'text-primary-600'
                    : it.muted
                      ? 'text-ink-300'
                      : 'text-ink-400 group-hover:text-primary-600',
                )}
              />
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.tag && (
                <span className="rounded-full bg-ink-100 px-2.5 py-1 text-[0.65rem] font-bold uppercase tracking-wide text-ink-500">
                  {it.tag}
                </span>
              )}
              {!!count && (
                <span
                  className="flex h-6 min-w-6 items-center justify-center rounded-full bg-accent-600 px-1.5 text-xs font-bold text-ink-900"
                  aria-label={`${count} por ler`}
                >
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </Link>
          </div>
        );
      })}
    </nav>
  );
}

/** Pesquisa global: campanhas (pesquisa real na API) e atalhos para módulos (relatórios, ajuda…). */
function GlobalSearch({ items }: { items: NavItem[] }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    return items.filter((i) => i.label.toLowerCase().includes(t)).slice(0, 5);
  }, [q, items]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  const go = (href: string) => {
    setOpen(false);
    setQ('');
    router.push(href);
  };
  return (
    <div ref={box} className="relative w-full max-w-[560px]">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          const t = q.trim();
          if (t) go(`/app/campanhas?q=${encodeURIComponent(t)}`);
        }}
      >
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-400" />
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          aria-label="Pesquisar campanhas, relatórios ou ajuda"
          placeholder="Pesquisar campanhas, relatórios ou ajuda..."
          className="h-12 w-full rounded-xl border border-ink-200 bg-field pl-12 pr-4 text-[0.98rem] text-ink-900 placeholder:text-ink-400 focus:border-primary-300 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-100"
        />
      </form>
      {open && q.trim() && (
        <ul className="absolute left-0 right-0 z-40 mt-2 overflow-hidden rounded-xl border border-ink-200 bg-white py-1 shadow-soft">
          <li>
            <button
              type="button"
              onClick={() => go(`/app/campanhas?q=${encodeURIComponent(q.trim())}`)}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-primary-50"
            >
              <Search className="h-4 w-4 text-primary-600" /> Procurar campanhas com «{q.trim()}»
            </button>
          </li>
          {matches.map((m) => (
            <li key={m.href}>
              <button
                type="button"
                onClick={() => go(m.href)}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-primary-50"
              >
                <m.icon className="h-4 w-4 text-ink-400" /> {m.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Shell({
  items,
  children,
  area,
}: {
  items: NavItem[];
  children: React.ReactNode;
  area: 'client' | 'admin';
}) {
  const { me, loading, orgId, switchOrg, logout } = useSession();
  const [open, setOpen] = useState(false);
  const [orgMenu, setOrgMenu] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  const client = area === 'client' && !!orgId;
  const notif = useApi<{ unread: number }>(client ? '/notifications' : null);
  const wallet = useApi<{ availableMinor: number }>(client ? '/wallet' : null);
  if (loading) return <LoadingBlock />;
  if (!me) return <LoadingBlock label="A redireccionar…" />;
  const org = me.organizations.find((o) => o.id === orgId);
  const isInternal = me.user.internalRoles.length > 0;
  const initials =
    me.user.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]!.toUpperCase())
      .join('') || 'PM';
  const unread = notif.data?.unread ?? 0;

  const sidebar = (
    <div className="flex h-full flex-col border-r border-ink-100 bg-white">
      <div className="flex items-center justify-between px-7 pb-6 pt-8">
        <Link
          href={area === 'admin' ? '/admin' : '/app'}
          className="flex items-center gap-2"
          aria-label="Início"
        >
          <BrandLogo variant="blue" height={30} withName />
        </Link>
        <button
          className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-50 lg:hidden"
          onClick={() => setOpen(false)}
          aria-label="Fechar menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      {area === 'admin' && (
        <p className="mx-7 -mt-2 mb-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-accent-100 px-3 py-1 text-[0.7rem] font-bold uppercase tracking-wide text-accent-900">
          <ShieldCheck className="h-3.5 w-3.5" /> Administração
        </p>
      )}
      <div className="flex-1 overflow-y-auto px-5 pb-4">
        <NavLinks items={items} onNavigate={() => setOpen(false)} counters={{ notifications: unread }} />
        <div className="mt-5 space-y-1 border-t border-ink-100 pt-4">
          {isInternal && area === 'client' && (
            <Link
              href="/admin"
              className="flex min-h-[2.8rem] items-center gap-3.5 rounded-xl px-4 text-[0.98rem] font-medium text-ink-700 hover:bg-primary-50/60 hover:text-primary-600"
            >
              <ShieldCheck className="h-5 w-5 text-ink-400" /> Administração
            </Link>
          )}
          {area === 'admin' && (
            <Link
              href="/app"
              className="flex min-h-[2.8rem] items-center gap-3.5 rounded-xl px-4 text-[0.98rem] font-medium text-ink-700 hover:bg-primary-50/60 hover:text-primary-600"
            >
              <Building2 className="h-5 w-5 text-ink-400" /> Painel do cliente
            </Link>
          )}
        </div>
      </div>
      <div className="border-t border-ink-100 p-5">
        <div className="flex items-center gap-3 rounded-2xl border border-ink-100 bg-white p-3 shadow-card">
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-600 text-sm font-bold text-white"
            aria-hidden
          >
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[0.98rem] font-semibold text-ink-900">{me.user.name}</p>
            <p className="truncate text-xs text-ink-500">
              {area === 'admin'
                ? 'Equipa Puro Marketing'
                : org
                  ? `${org.name} · ${ROLE_LABEL[org.role] ?? ''}`
                  : ''}
            </p>
          </div>
          <button
            onClick={logout}
            className="rounded-lg p-2 text-ink-400 hover:bg-ink-50 hover:text-primary-600"
            aria-label="Terminar sessão"
            title="Terminar sessão"
          >
            <LogOut className="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>
  );

  const roundBtn =
    'relative flex h-10 w-10 shrink-0 sm:h-12 sm:w-12 items-center justify-center rounded-full border border-ink-200 bg-white text-ink-600 transition hover:border-primary-200 hover:text-primary-600';

  return (
    <div className="min-h-screen bg-surface lg:pl-[280px] xl:pl-[318px]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[280px] lg:block xl:w-[318px]">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-ink-900/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-80 max-w-[86vw]">{sidebar}</div>
        </div>
      )}
      <header className="sticky top-0 z-20 border-b border-ink-100 bg-white">
        <div className="flex min-h-[4.5rem] items-center gap-2 px-3 sm:gap-3 sm:px-4 py-3 sm:px-6 lg:min-h-[6.3rem] lg:px-10">
          <button
            className="-ml-1 rounded-lg p-2 text-ink-600 hover:bg-ink-50 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Abrir menu"
            data-tour="menu"
            aria-expanded={open}
          >
            <Menu className="h-6 w-6" />
          </button>
          <div className="lg:hidden">
            <BrandLogo variant="blue" height={28} />
          </div>
          {area === 'client' && (
            <div className="hidden flex-1 md:block">
              <GlobalSearch items={items} />
            </div>
          )}
          {area === 'admin' && <div className="hidden flex-1 md:block" />}
          <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-3">
            {area === 'client' && me.organizations.length > 0 && (
              <div className="relative">
                <button
                  className="flex max-w-[34vw] items-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold text-ink-800 hover:bg-ink-50 sm:max-w-[220px]"
                  onClick={() => setOrgMenu((v) => !v)}
                  aria-haspopup="listbox"
                  aria-expanded={orgMenu}
                  aria-label={`Empresa activa: ${org?.name ?? 'Organização'}`}
                >
                  <Building2 className="h-4 w-4 shrink-0 text-primary-600" />
                  <span className="truncate">{org?.name ?? 'Organização'}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-ink-400" />
                </button>
                {orgMenu && (
                  <ul
                    role="listbox"
                    className="absolute right-0 z-40 mt-2 w-72 overflow-hidden rounded-xl border border-ink-200 bg-white py-1 shadow-soft"
                  >
                    {me.organizations.map((o) => (
                      <li key={o.id}>
                        <button
                          role="option"
                          aria-selected={o.id === orgId}
                          className={cn(
                            'w-full px-4 py-2.5 text-left text-sm hover:bg-primary-50',
                            o.id === orgId && 'font-semibold text-primary-600',
                          )}
                          onClick={() => switchOrg(o.id)}
                        >
                          {o.name}{' '}
                          <span className="text-xs font-normal text-ink-400">
                            ({ROLE_LABEL[o.role]?.toLowerCase()})
                          </span>
                        </button>
                      </li>
                    ))}
                    <li className="border-t border-ink-100">
                      <Link
                        href="/app/empresas"
                        onClick={() => setOrgMenu(false)}
                        className="flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-primary-600 hover:bg-primary-50"
                      >
                        <Plus className="h-4 w-4" /> Gerir empresas
                      </Link>
                    </li>
                  </ul>
                )}
              </div>
            )}
            {client && (
              <div className="hidden items-center gap-3 border-l border-ink-100 pl-4 sm:flex">
                <div className="text-right">
                  <p className="text-[0.68rem] font-bold uppercase tracking-[0.08em] text-ink-400">
                    Saldo disponível
                  </p>
                  <p
                    className="text-[1.15rem] font-bold leading-tight text-primary-600"
                    data-testid="header-balance"
                  >
                    {wallet.data ? formatKz(wallet.data.availableMinor, true) : '—'}
                  </p>
                </div>
                <Link
                  href="/app/carteira?carregar=1"
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-50 text-primary-600 hover:bg-primary-100"
                  aria-label="Carregar a carteira"
                  title="Carregar a carteira"
                >
                  <Plus className="h-5 w-5" />
                </Link>
              </div>
            )}
            {client && <HelpMenu />}
            {area === 'client' && (
              <Link
                href="/app/notificacoes"
                className={roundBtn}
                aria-label={`Notificações${unread ? ` (${unread} por ler)` : ''}`}
              >
                <Bell className="h-5 w-5" />
                {!!unread && (
                  <span className="absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-accent-600 ring-2 ring-white" />
                )}
              </Link>
            )}
            <Link
              href={area === 'admin' ? '/admin/integracoes' : '/app/definicoes'}
              className={cn(roundBtn, 'hidden sm:flex')}
              aria-label="Definições"
              title="Definições"
            >
              <Settings className="h-5 w-5" />
            </Link>
          </div>
        </div>
      </header>
      <main id="conteudo" className="mx-auto max-w-[1520px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
        {area === 'client' && !me.user.emailVerified && (
          <Alert tone="warning" className="mb-4" title="Confirme o seu e-mail">
            Enviámos uma ligação de confirmação. É necessária para enviar campanhas.
          </Alert>
        )}
        {children}
      </main>
      {client && <OnboardingTour />}
    </div>
  );
}
