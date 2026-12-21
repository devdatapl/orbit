"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { api, type Page, type ProjectRow, type ProjectStatus } from "@/lib/api";
import { can } from "@/lib/permissions";
import { useOrg } from "@/lib/session";

const STATUS_STYLE: Record<ProjectStatus, string> = {
  active: "bg-emerald-100 text-emerald-700",
  on_hold: "bg-amber-100 text-amber-700",
  archived: "bg-slate-100 text-slate-500",
};

export default function ProjectsPage() {
  const org = useOrg();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ key: "", name: "" });

  const projects = useQuery({
    queryKey: ["org", org.id, "projects", search],
    queryFn: () =>
      api<Page<ProjectRow>>(`/orgs/${org.id}/projects?pageSize=50${search ? `&q=${encodeURIComponent(search)}` : ""}`),
  });

  const create = useMutation({
    mutationFn: () => api<ProjectRow>(`/orgs/${org.id}/projects`, { method: "POST", json: form }),
    onSuccess: () => {
      setForm({ key: "", name: "" });
      setCreating(false);
      qc.invalidateQueries({ queryKey: ["org", org.id] });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Projects</h1>
        {can(org.role, "projects:write") && (
          <button className="btn" onClick={() => setCreating((v) => !v)}>
            New project
          </button>
        )}
      </div>

      {creating && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
          className="card flex items-end gap-3 p-4"
        >
          <label className="w-32 text-sm">
            Key
            <input
              className="input mt-1 uppercase"
              value={form.key}
              maxLength={10}
              onChange={(e) => setForm({ ...form, key: e.target.value })}
            />
          </label>
          <label className="flex-1 text-sm">
            Name
            <input className="input mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <button className="btn" disabled={create.isPending}>
            Create
          </button>
          {create.isError && <p className="text-sm text-red-600">{create.error.message}</p>}
        </form>
      )}

      <input
        className="input max-w-sm"
        placeholder="Search projects…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <div className="grid grid-cols-3 gap-4">
        {projects.data?.items.map((p) => {
          const total = p.openTasks + p.doneTasks;
          return (
            <Link key={p.id} href={`/projects/${p.id}`} className="card block p-5 hover:border-brand">
              <div className="flex items-start justify-between">
                <span className="rounded bg-brand-light px-2 py-0.5 font-mono text-xs font-semibold text-brand">{p.key}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[p.status]}`}>{p.status.replace("_", " ")}</span>
              </div>
              <h2 className="mt-3 font-medium">{p.name}</h2>
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full bg-emerald-500" style={{ width: `${total ? (p.doneTasks / total) * 100 : 0}%` }} />
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {p.doneTasks}/{total} tasks done · {p.openTasks} open
              </p>
            </Link>
          );
        })}
      </div>
      {projects.data?.items.length === 0 && <p className="text-slate-400">No projects found.</p>}
    </div>
  );
}
