"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Member, type Role } from "@/lib/api";
import { assignableRoles, can } from "@/lib/permissions";
import { useOrg, useSession } from "@/lib/session";

export default function MembersPage() {
  const org = useOrg();
  const { me } = useSession();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const manage = can(org.role, "members:manage");

  const members = useQuery({
    queryKey: ["org", org.id, "members"],
    queryFn: () => api<Member[]>(`/orgs/${org.id}/members`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["org", org.id, "members"] });

  const add = useMutation({
    mutationFn: () => api(`/orgs/${org.id}/members`, { method: "POST", json: { email, role } }),
    onSuccess: () => {
      setEmail("");
      refresh();
    },
  });
  const change = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      api(`/orgs/${org.id}/members/${userId}`, { method: "PATCH", json: { role } }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => api(`/orgs/${org.id}/members/${userId}`, { method: "DELETE" }),
    onSettled: refresh,
  });
  const error = add.error ?? change.error ?? remove.error;

  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-semibold">Members</h1>

      {manage && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="card flex items-end gap-3 p-4"
        >
          <label className="flex-1 text-sm">
            Add an existing user by email
            <input type="email" className="input mt-1" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <select className="input w-36" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {assignableRoles(org.role, "viewer").map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <button className="btn" disabled={add.isPending}>
            Add
          </button>
        </form>
      )}
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}

      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">Member</th>
              <th className="px-4 py-2 font-medium">Role</th>
              <th className="px-4 py-2 font-medium">Joined</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {members.data?.map((m) => {
              const options = assignableRoles(org.role, m.role);
              const isMe = m.userId === me?.id;
              return (
                <tr key={m.userId} className="border-t">
                  <td className="px-4 py-3">
                    <div className="font-medium">
                      {m.name} {isMe && <span className="text-xs text-slate-400">(you)</span>}
                    </div>
                    <div className="text-xs text-slate-500">{m.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    {options.length > 0 && !isMe ? (
                      <select
                        className="rounded border px-2 py-1"
                        value={m.role}
                        onChange={(e) => change.mutate({ userId: m.userId, role: e.target.value as Role })}
                      >
                        {[...new Set([m.role, ...options])].map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">{m.role}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-500">{new Date(m.joinedAt).toLocaleDateString("en-GB")}</td>
                  <td className="px-4 py-3 text-right">
                    {(isMe || options.length > 0) && (
                      <button onClick={() => remove.mutate(m.userId)} className="text-xs text-slate-400 hover:text-red-600">
                        {isMe ? "Leave" : "Remove"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
