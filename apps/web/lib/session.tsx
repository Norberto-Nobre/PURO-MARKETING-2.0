'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, getOrgId, setOrgId } from './api';

export interface Me {
  user: {
    id: string;
    email: string;
    name: string;
    emailVerified: boolean;
    mfaEnabled: boolean;
    internalRoles: string[];
    permissions: string[];
  };
  session: { mfaVerified: boolean; activeOrganizationId: string | null };
  organizations: { id: string; name: string; role: string; status: string }[];
}

const Ctx = createContext<{
  me: Me | null;
  loading: boolean;
  orgId: string | null;
  switchOrg: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
} | null>(null);

export function SessionProvider({
  children,
  require = true,
}: {
  children: React.ReactNode;
  require?: boolean;
}) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [orgId, setOrg] = useState<string | null>(null);
  const router = useRouter();
  const refresh = useCallback(async () => {
    try {
      const m = await api.get<Me>('/auth/me');
      setMe(m);
      const stored = getOrgId();
      const valid =
        m.organizations.find((o) => o.id === stored)?.id ??
        m.session.activeOrganizationId ??
        m.organizations[0]?.id ??
        null;
      setOrgId(valid);
      setOrg(valid);
    } catch (e) {
      setMe(null);
      if (require && e instanceof ApiError && e.status === 401)
        router.replace(`/entrar?voltar=${encodeURIComponent(window.location.pathname)}`);
    } finally {
      setLoading(false);
    }
  }, [require, router]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  const switchOrg = useCallback(async (id: string) => {
    await api.post(`/organizations/${id}/activate`);
    setOrgId(id);
    setOrg(id);
    window.location.reload();
  }, []);
  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    setOrgId(null);
    window.location.href = '/entrar';
  }, []);
  return <Ctx.Provider value={{ me, loading, orgId, switchOrg, refresh, logout }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSession fora do SessionProvider');
  return c;
}
