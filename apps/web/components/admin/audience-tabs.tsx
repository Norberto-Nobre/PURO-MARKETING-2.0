'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/admin/publicos', label: 'Modelos de público' },
  { href: '/admin/publicos/negocios', label: 'Negócios associados' },
  { href: '/admin/publicos/desempenho', label: 'Desempenho dos Públicos' },
];

export function AudienceTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Públicos" className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={path === t.href ? 'page' : undefined}
          className={cn(
            'rounded-lg px-3 py-1.5 text-sm font-medium',
            path === t.href ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100',
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
