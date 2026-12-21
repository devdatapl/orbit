"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "next/navigation";
import { useState } from "react";
import { api, type Member, type Page, type Priority, type Project, type TaskRow, type TaskStatus } from "@/lib/api";
import { PRIORITY_STYLE, STATUS_LABEL } from "@/lib/format";
import { can } from "@/lib/permissions";
import { useOrg } from "@/lib/session";

const COLUMNS = Object.keys(STATUS_LABEL) as TaskStatus[];

export default function ProjectBoard() {
  const { id } = useParams<{ id: string }>();
  const org = useOrg();
  const qc = useQueryClient();
  const base = `/orgs/${org.id}/projects/${id}`;
  const writable = can(org.role, "tasks:write");
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");

  const project = useQuery({ queryKey: ["org", org.id, "project", id], queryFn: () => api<Project>(base) });
  const tasks = useQuery({
    queryKey: ["org", org.id, "tasks", id],
    queryFn: () => api<Page<TaskRow>>(`${base}/tasks?pageSize=100`),
  });
  const members = useQuery({
    queryKey: ["org", org.id, "members"],
    queryFn: () => api<Member[]>(`/orgs/${org.id}/members`),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["org", org.id] });
  const create = useMutation({
    mutationFn: () => api(`${base}/tasks`, { method: "POST", json: { title, priority } }),
    onSuccess: () => {
      setTitle("");
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ taskId, ...patch }: { taskId: string; status?: TaskStatus; assigneeId?: string | null }) =>
      api(`${base}/tasks/${taskId}`, { method: "PATCH", json: patch }),
    onSettled: refresh,
  });

  if (!project.data) return <p className="text-slate-400">Loading…</p>;

  return (
    <div className="space-y-6">
      <div>
        <span className="font-mono text-sm text-brand">{project.data.key}</span>
        <h1 className="text-2xl font-semibold">{project.data.name}</h1>
      </div>

      {writable && project.data.status !== "archived" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) create.mutate();
          }}
          className="flex gap-2"
        >
          <input className="input max-w-lg" placeholder="Add a task…" value={title} onChange={(e) => setTitle(e.target.value)} />
          <select className="input w-36" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {(["critical", "high", "medium", "low"] as Priority[]).map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <button className="btn" disabled={create.isPending}>
            Add
          </button>
        </form>
      )}
      {(create.isError || update.isError) && (
        <p className="text-sm text-red-600">{(create.error ?? update.error)?.message}</p>
      )}

      <div className="grid grid-cols-4 gap-4">
        {COLUMNS.map((col) => {
          const items = tasks.data?.items.filter((t) => t.status === col) ?? [];
          return (
            <section key={col} className="rounded-xl bg-slate-100/70 p-3">
              <h2 className="mb-3 flex items-center justify-between px-1 text-sm font-medium text-slate-600">
                {STATUS_LABEL[col]} <span className="text-slate-400">{items.length}</span>
              </h2>
              <div className="space-y-2">
                {items.map((t) => (
                  <article key={t.id} className="card space-y-2 p-3 text-sm shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs text-slate-400">
                        {project.data.key}-{t.number}
                      </span>
                      <span className={`rounded px-1.5 py-0.5 text-[11px] ${PRIORITY_STYLE[t.priority]}`}>{t.priority}</span>
                    </div>
                    <p className="leading-snug">{t.title}</p>
                    {t.dueDate && <p className="text-xs text-slate-400">due {t.dueDate}</p>}
                    {writable ? (
                      <div className="flex gap-1">
                        <select
                          aria-label="Status"
                          className="w-1/2 rounded border px-1 py-0.5 text-xs"
                          value={t.status}
                          onChange={(e) => update.mutate({ taskId: t.id, status: e.target.value as TaskStatus })}
                        >
                          {COLUMNS.map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABEL[s]}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Assignee"
                          className="w-1/2 rounded border px-1 py-0.5 text-xs"
                          value={t.assignee?.id ?? ""}
                          onChange={(e) => update.mutate({ taskId: t.id, assigneeId: e.target.value || null })}
                        >
                          <option value="">Unassigned</option>
                          {members.data?.map((m) => (
                            <option key={m.userId} value={m.userId}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">{t.assignee?.name ?? "Unassigned"}</p>
                    )}
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
