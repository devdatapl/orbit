"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, type AuditRow, type Page } from "@/lib/api";
import { describeAudit } from "@/lib/format";
import { can } from "@/lib/permissions";
import { useOrg } from "@/lib/session";

const ENTITY_TYPES = ["", "organization", "membership", "team", "project", "task"];

export default function AuditPage() {
  const org = useOrg();
  const [entityType, setEntityType] = useState("");
  const [page, setPage] = useState(1);

  const logs = useQuery({
    queryKey: ["org", org.id, "audit", entityType, page],
    queryFn: () =>
      api<Page<AuditRow>>(`/orgs/${org.id}/audit-logs?page=${page}&pageSize=25${entityType ? `&entityType=${entityType}` : ""}`),
    enabled: can(org.role, "audit:read"),
    placeholderData: keepPreviousData,
  });

  if (!can(org.role, "audit:read")) return <p className="text-slate-500">Admins and owners only.</p>;
  const pages = logs.data ? Math.max(1, Math.ceil(logs.data.total / logs.data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Audit log</h1>
          <p className="text-sm text-slate-500">Append-only record of every change, written in the same transaction.</p>
        </div>
        <select
          className="input w-48"
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(1);
          }}
        >
          {ENTITY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t || "All entities"}
            </option>
          ))}
        </select>
      </div>

      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">When</th>
              <th className="px-4 py-2 font-medium">Actor</th>
              <th className="px-4 py-2 font-medium">Action</th>
              <th className="px-4 py-2 font-medium">Changes</th>
            </tr>
          </thead>
          <tbody>
            {logs.data?.items.map((l) => (
              <tr key={l.id} className="border-t align-top">
                <td className="whitespace-nowrap px-4 py-2 text-slate-500">
                  {new Date(l.createdAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}
                </td>
                <td className="px-4 py-2">{l.actor?.name ?? "–"}</td>
                <td className="px-4 py-2">
                  <code className="rounded bg-brand-light px-1.5 py-0.5 text-xs text-brand">{l.action}</code>
                </td>
                <td className="px-4 py-2 font-mono text-xs text-slate-600">{describeAudit(l.changes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-end gap-3 text-sm">
        <button className="rounded border px-3 py-1 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Previous
        </button>
        <span className="text-slate-500">
          Page {page} of {pages}
        </span>
        <button className="rounded border px-3 py-1 disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}
