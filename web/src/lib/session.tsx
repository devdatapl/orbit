"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, tokenStore, type Me, type OrgSummary } from "./api";

const ORG_KEY = "orbit.org";

interface Session {
  me: Me | null | undefined; // undefined while loading
  org: OrgSummary | undefined;
  selectOrg: (id: string) => void;
  login: (email: string, password: string) => Promise<void>;
  register: (data: { email: string; name: string; password: string; organizationName: string }) => Promise<void>;
  logout: () => void;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [orgId, setOrgId] = useState<string | null>(null);

  useEffect(() => setOrgId(localStorage.getItem(ORG_KEY)), []);

  const { data: me, isPending } = useQuery({
    queryKey: ["me"],
    queryFn: () => (tokenStore.get() ? api<Me>("/auth/me").catch(() => null) : null),
  });

  // Fall back to the first organization if the stored one is gone (e.g. membership removed).
  const org = me?.organizations.find((o) => o.id === orgId) ?? me?.organizations[0];

  const selectOrg = useCallback(
    (id: string) => {
      localStorage.setItem(ORG_KEY, id);
      setOrgId(id);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] === "org" });
    },
    [qc],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const { accessToken } = await api<{ accessToken: string }>("/auth/login", {
        method: "POST",
        json: { email, password },
      });
      tokenStore.set(accessToken);
      await qc.invalidateQueries({ queryKey: ["me"] });
    },
    [qc],
  );

  const register = useCallback<Session["register"]>(
    async (data) => {
      const res = await api<{ accessToken: string; organization: { id: string } }>("/auth/register", {
        method: "POST",
        json: data,
      });
      tokenStore.set(res.accessToken);
      selectOrg(res.organization.id);
      await qc.invalidateQueries({ queryKey: ["me"] });
    },
    [qc, selectOrg],
  );

  const logout = useCallback(() => {
    tokenStore.clear();
    qc.clear();
    window.location.href = "/login";
  }, [qc]);

  return (
    <Ctx.Provider value={{ me: isPending ? undefined : me, org, selectOrg, login, register, logout }}>
      {children}
    </Ctx.Provider>
  );
}

export function useSession() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}

/** The active organization; only call inside the authenticated layout. */
export function useOrg(): OrgSummary {
  const { org } = useSession();
  if (!org) throw new Error("No active organization");
  return org;
}
