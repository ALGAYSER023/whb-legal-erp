import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';

export type Staff = {
  id: string;
  full_name: string;
  username: string;
  email?: string | null;
  role: string;
  title?: string | null;
  can_delete: number;
};

type Perms = { modules: string[]; canDelete: boolean };

type Ctx = {
  user: Staff | null;
  perms: Perms | null;
  needsSetup: boolean;
  loading: boolean;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<Ctx>({
  user: null,
  perms: null,
  needsSetup: false,
  loading: true,
  logout: async () => {},
  refresh: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Staff | null>(null);
  const [perms, setPerms] = useState<Perms | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const status = await api.get('/auth/status');
      setNeedsSetup(Boolean(status.needsSetup));
      if (status.user) {
        const boot = await api.get('/bootstrap');
        setUser(boot.user);
        setPerms(boot.perms);
      } else {
        setUser(null);
        setPerms(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    await api.post('/auth/logout');
    setUser(null);
    setPerms(null);
  }, []);

  return <AuthContext.Provider value={{ user, perms, needsSetup, loading, logout, refresh }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
