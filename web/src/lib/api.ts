export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const TOKEN_KEY = "orbit.token";

export type Role = "owner" | "admin" | "member" | "viewer";
export type TaskStatus = "todo" | "in_progress" | "review" | "done";
export type Priority = "low" | "medium" | "high" | "critical";
export type ProjectStatus = "active" | "on_hold" | "archived";

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  role: Role;
}
export interface Me {
  id: string;
  email: string;
  name: string;
  organizations: OrgSummary[];
}
export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
export interface ProjectRow {
  id: string;
  key: string;
  name: string;
  status: ProjectStatus;
  openTasks: number;
  doneTasks: number;
  createdAt: string;
}
export interface Project extends Omit<ProjectRow, "openTasks" | "doneTasks"> {
  description: string | null;
  teamId: string | null;
}
export interface TaskRow {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
  priority: Priority;
  dueDate: string | null;
  assignee: { id: string; name: string } | null;
}
export interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
}
export interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  changes: Record<string, { from: unknown; to: unknown }>;
  requestId: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
}
export interface Dashboard {
  members: number;
  projects: Partial<Record<ProjectStatus, number>>;
  tasks: Partial<Record<TaskStatus, number>>;
  overdueTasks: number;
  recentActivity: { id: string; action: string; entityType: string; createdAt: string; actorName: string | null }[];
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const tokenStore = {
  get: () => (typeof window === "undefined" ? null : localStorage.getItem(TOKEN_KEY)),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = tokenStore.get();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`${API_URL}/api${path}`, { ...init, headers, body });
  if (res.status === 401) tokenStore.clear();
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = Array.isArray(err.message) ? err.message.join("; ") : (err.message ?? res.statusText);
    throw new ApiError(res.status, msg);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}
