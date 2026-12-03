'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Bell, Building2, ChevronDown, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/api';
import { Alert, LoadingBlock, Wordmark } from '@/components/ui';
import { HelpMenu, OnboardingTour } from '@/components/onboarding';

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  exact?: boolean;
}

function NavLinks({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav aria-label="Navegação principal" className="space-y-0.5">
      {items.map((it) => {
        const active = it.exact ? path === it.href : path === it.href || path.startsWith(it.href + '/');
        return (
          <Link
            key={it.href}
            href={it.href}
            onClick={onNavigate}
            data-tour={it.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              active ? 'bg-white/15 text-white' : 'text-indigo-100 hover:bg-white/10 hover:text-white',
            )}
          >
            <it.icon className="h-4 w-4 shrink-0" />
            {it.label}
          </Link>
        );
      })}
    </nav>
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
  const notif = useApi<{ unread: number }>(area === 'client' && orgId ? '/notifications' : null);
  if (loading) return <LoadingBlock />;
  if (!me) return <LoadingBlock label="A redireccionar…" />;
  const org = me.organizations.find((o) => o.id === orgId);
  const isInternal = me.user.internalRoles.length > 0;

  const sidebar = (
    <div className="flex h-full flex-col bg-gradient-to-b from-brand-800 to-brand-900 px-3 py-4">
      <div className="mb-6 flex items-center justify-between px-2">
        <Link href={area === 'admin' ? '/admin' : '/app'} className="flex items-center gap-2">
          <Wordmark light />
          {area === 'admin' && (
            <span className="rounded bg-amber-400 px-1.5 text-[10px] font-bold uppercase text-amber-950">
              Admin
            </span>
          )}
        </Link>
        <button
          className="rounded-md p-1 text-indigo-100 lg:hidden"
          onClick={() => setOpen(false)}
          aria-label="Fechar menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        <NavLinks items={items} onNavigate={() => setOpen(false)} />
      </div>
      <div className="mt-4 space-y-1 border-t border-white/10 pt-4">
        {isInternal && area === 'client' && (
          <Link
            href="/admin"
            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-indigo-100 hover:bg-white/10"
          >
            <ShieldCheck className="h-4 w-4" /> Administração
          </Link>
        )}
        {area === 'admin' && (
          <Link
            href="/app"
            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-indigo-100 hover:bg-white/10"
          >
            <Building2 className="h-4 w-4" /> Painel do cliente
          </Link>
        )}
        <button
          onClick={logout}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-indigo-100 hover:bg-white/10"
        >
          <LogOut className="h-4 w-4" /> Terminar sessão
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw]">{sidebar}</div>
        </div>
      )}
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6">
        <button
          className="-ml-1 rounded-md p-2 text-slate-600 lg:hidden"
          onClick={() => setOpen(true)}
          aria-label="Abrir menu"
          data-tour="menu"
          aria-expanded={open}
        >
          <Menu className="h-5 w-5" />
        </button>
        {area === 'client' && me.organizations.length > 0 && (
          <div className="relative">
            <button
              className="flex max-w-[52vw] items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100"
              onClick={() => setOrgMenu((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={orgMenu}
            >
              <Building2 className="h-4 w-4 shrink-0 text-slate-500" />
              <span className="truncate">{org?.name ?? 'Organização'}</span>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
            {orgMenu && (
              <ul
                role="listbox"
                className="absolute left-0 mt-1 w-64 rounded-lg border bg-white py-1 shadow-lg"
              >
                {me.organizations.map((o) => (
                  <li key={o.id}>
                    <button
                      role="option"
                      aria-selected={o.id === orgId}
                      className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                      onClick={() => switchOrg(o.id)}
                    >
                      {o.name}{' '}
                      <span className="text-xs text-slate-400">
                        (
                        {o.role === 'OWNER'
                          ? 'proprietário'
                          : o.role === 'ADMIN'
                            ? 'administrador'
                            : 'colaborador'}
                        )
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          {area === 'client' && orgId && <HelpMenu />}
          {area === 'client' && (
            <Link
              href="/app/notificacoes"
              className="relative rounded-full p-2 text-slate-600 hover:bg-slate-100"
              aria-label={`Notificações${notif.data?.unread ? ` (${notif.data.unread} por ler)` : ''}`}
            >
              <Bell className="h-5 w-5" />
              {!!notif.data?.unread && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500" />
              )}
            </Link>
          )}
          <span className="hidden text-sm text-slate-600 sm:inline">{me.user.name}</span>
          <span
            className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700"
            aria-hidden
          >
            {me.user.name.slice(0, 1).toUpperCase()}
          </span>
        </div>
      </header>
      <main id="conteudo" className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {area === 'client' && !me.user.emailVerified && (
          <Alert tone="warning" className="mb-4" title="Confirme o seu e-mail">
            Enviámos uma ligação de confirmação. É necessária para enviar campanhas.
          </Alert>
        )}
        {children}
      </main>
      {area === 'client' && orgId && <OnboardingTour />}
    </div>
  );
}
