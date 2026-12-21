"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { can } from "@/lib/permissions";
import { useSession } from "@/lib/session";

export default function AppLayout({ children }: { children: ReactNode }) {
  const { me, org, selectOrg, logout } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (me === null) router.replace("/login");
  }, [me, router]);

  if (!me || !org) return <div className="p-10 text-slate-400">Loading…</div>;

  const nav = [
    { href: "/dashboard", label: "Dashboard", icon: "▦" },
    { href: "/projects", label: "Projects", icon: "▤" },
    { href: "/members", label: "Members", icon: "◉" },
    ...(can(org.role, "audit:read") ? [{ href: "/audit", label: "Audit log", icon: "⌁" }] : []),
  ];

  return (
    <div className="grid min-h-screen grid-cols-[240px_1fr]">
      <aside className="flex flex-col border-r bg-white">
        <div className="border-b p-4">
          <div className="mb-3 text-lg font-semibold text-brand">◎ Orbit</div>
          <label className="text-xs font-medium uppercase text-slate-400">Organization</label>
          <select
            value={org.id}
            onChange={(e) => {
              selectOrg(e.target.value);
              router.push("/dashboard");
            }}
            className="input mt-1"
          >
            {me.organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <span className="mt-2 inline-block rounded-full bg-brand-light px-2 py-0.5 text-xs font-medium text-brand">
            {org.role}
          </span>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${
                pathname.startsWith(n.href) ? "bg-brand-light font-medium text-brand" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <span className="w-4 text-center">{n.icon}</span>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="border-t p-4 text-sm">
          <div className="font-medium">{me.name}</div>
          <div className="truncate text-xs text-slate-500">{me.email}</div>
          <button onClick={logout} className="mt-2 text-xs text-slate-500 hover:text-brand">
            Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 p-8">{children}</main>
    </div>
  );
}
