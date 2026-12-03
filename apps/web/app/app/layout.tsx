'use client';
import { SessionProvider } from '@/lib/session';
import { Shell } from '@/components/shell';
import { CLIENT_NAV } from '@/components/client-nav';
import { OnboardingProvider } from '@/components/onboarding';

export default function ClientLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <OnboardingProvider>
        <Shell items={CLIENT_NAV} area="client">
          {children}
        </Shell>
      </OnboardingProvider>
    </SessionProvider>
  );
}
