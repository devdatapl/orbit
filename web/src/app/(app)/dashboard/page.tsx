"use client";

import { useQuery } from "@tanstack/react-query";
import { api, type Dashboard, type TaskStatus } from "@/lib/api";
import { STATUS_LABEL, timeAgo } from "@/lib/format";
import { useOrg } from "@/lib/session";

const STATUS_COLOR: Record<TaskStatus, string> = {
  todo: "bg-slate-300",
  in_progress: "bg-indigo-500",
  review: "bg-amber-400",
  done: "bg-emerald-500",
};

export default function DashboardPage() {
  const org = useOrg();
  const { data } = useQuery({
    queryKey: ["org", org.id, "dashboard"],
    queryFn: () => api<Dashboard>(`/orgs/${org.id}/dashboard`),
  });

  if (!data) return <p className="text-slate-400">Loading…</p>;

  const totalTasks = Object.values(data.tasks).reduce((a, b) => a + (b ?? 0), 0);
  const done = data.tasks.done ?? 0;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{org.name}</h1>

      <div className="grid grid-cols-4 gap-4">
        <Stat label="Active projects" value={data.projects.active ?? 0} />
        <Stat label="Open tasks" value={totalTasks - done} />
        <Stat label="Overdue" value={data.overdueTasks} tone={data.overdueTasks > 0 ? "warn" : undefined} />
        <Stat label="Members" value={data.members} />
      </div>

      <div className="grid grid-cols-[1.4fr_1fr] gap-6">
        <section className="card p-5">
          <h2 className="mb-4 font-medium">Tasks by status</h2>
          <div className="mb-4 flex h-3 overflow-hidden rounded-full bg-slate-100">
            {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((s) => (
              <div
                key={s}
                className={STATUS_COLOR[s]}
                style={{ width: `${totalTasks ? ((data.tasks[s] ?? 0) / totalTasks) * 100 : 0}%` }}
              />
            ))}
          </div>
          <ul className="grid grid-cols-2 gap-3 text-sm">
            {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((s) => (
              <li key={s} className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${STATUS_COLOR[s]}`} />
                <span className="text-slate-600">{STATUS_LABEL[s]}</span>
                <span className="ml-auto font-medium">{data.tasks[s] ?? 0}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-slate-500">
            {totalTasks ? Math.round((done / totalTasks) * 100) : 0}% of all tasks completed
          </p>
        </section>

        <section className="card p-5">
          <h2 className="mb-3 font-medium">Recent activity</h2>
          <ul className="space-y-3 text-sm">
            {data.recentActivity.map((a) => (
              <li key={a.id} className="flex gap-3">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                <div className="min-w-0">
                  <span className="font-medium">{a.actorName ?? "System"}</span>{" "}
                  <code className="rounded bg-slate-100 px-1 text-xs">{a.action}</code>
                  <div className="text-xs text-slate-400">{timeAgo(a.createdAt)}</div>
                </div>
              </li>
            ))}
            {data.recentActivity.length === 0 && <li className="text-slate-400">Nothing yet.</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "warn" }) {
  return (
    <div className="card p-5">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`mt-1 text-3xl font-semibold ${tone === "warn" ? "text-orange-600" : ""}`}>{value}</div>
    </div>
  );
}
