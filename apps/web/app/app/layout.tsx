'use client';
import { SessionProvider } from '@/lib/session';
import { Shell } from '@/components/shell';
import { CLIENT_NAV } from '@/components/client-nav';

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <Shell items={CLIENT_NAV} area="client">
        {children}
      </Shell>
    </SessionProvider>
  );
}
