"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useSession } from "@/lib/session";

const loginSchema = z.object({
  email: z.email("Enter a valid email"),
  password: z.string().min(1, "Required"),
});
const registerSchema = loginSchema.extend({
  name: z.string().min(1, "Required"),
  password: z.string().min(10, "At least 10 characters"),
  organizationName: z.string().min(2, "At least 2 characters"),
});
type Values = z.infer<typeof registerSchema>;

export default function LoginPage() {
  const { login, register: signUp } = useSession();
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(mode === "login" ? (loginSchema as unknown as typeof registerSchema) : registerSchema),
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      if (mode === "login") await login(v.email, v.password);
      else await signUp(v);
      router.push("/dashboard");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  });

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-brand-dark p-12 text-white lg:flex">
        <span className="text-xl font-semibold">◎ Orbit</span>
        <div className="space-y-4">
          <h1 className="text-3xl font-semibold leading-tight">Projects, teams and an audit trail your security team will like.</h1>
          <p className="text-indigo-200">Multi-tenant · role-based access · every change recorded.</p>
        </div>
        <span className="text-sm text-indigo-300">Demo: owner@orbit.test / orbit-demo-2026</span>
      </section>

      <section className="flex items-center justify-center p-6">
        <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4">
          <div>
            <h2 className="text-2xl font-semibold">{mode === "login" ? "Sign in" : "Create your workspace"}</h2>
            <p className="text-sm text-slate-500">
              {mode === "login" ? "Welcome back." : "You become the owner of a new organization."}
            </p>
          </div>

          {mode === "register" && (
            <>
              <Field label="Full name" error={errors.name?.message}>
                <input className="input" {...form.register("name")} />
              </Field>
              <Field label="Organization" error={errors.organizationName?.message}>
                <input className="input" placeholder="Acme GmbH" {...form.register("organizationName")} />
              </Field>
            </>
          )}
          <Field label="Email" error={errors.email?.message}>
            <input type="email" autoComplete="email" className="input" {...form.register("email")} />
          </Field>
          <Field label="Password" error={errors.password?.message}>
            <input
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              className="input"
              {...form.register("password")}
            />
          </Field>

          {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          <button disabled={isSubmitting} className="btn w-full">
            {isSubmitting ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              form.clearErrors();
            }}
            className="w-full text-sm text-slate-500 hover:text-brand"
          >
            {mode === "login" ? "New here? Create a workspace" : "Already have an account? Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      {children}
      {error && <span className="text-xs text-red-600">{error}</span>}
    </label>
  );
}
