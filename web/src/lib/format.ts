import type { Priority, TaskStatus } from "./api";

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  done: "Done",
};

export const PRIORITY_STYLE: Record<Priority, string> = {
  critical: "bg-red-100 text-red-700",
  high: "bg-orange-100 text-orange-700",
  medium: "bg-slate-100 text-slate-600",
  low: "bg-slate-50 text-slate-400",
};

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "–" : String(v));

export function describeAudit(changes: Record<string, { from: unknown; to: unknown }>): string {
  return Object.entries(changes)
    .map(([k, { from, to }]) => `${k}: ${show(from)} → ${show(to)}`)
    .join(" · ");
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
