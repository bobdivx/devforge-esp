/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  disabled: boolean;
  createdAt: string | null;
}

const ROLES: [string, string][] = [
  ["admin", "Admin"],
  ["owner", "Responsable"],
  ["staff", "Équipe"],
  ["guest", "Invité"],
];

function roleLabel(role: string): string {
  return ROLES.find(([value]) => value === role)?.[1] ?? role;
}

export function UsersAdmin() {
  const guard = useGuard("admin");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "staff" });

  async function reload() {
    setUsers(await apiJson<UserRow[]>("/api/admin/users"));
  }

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    let stopped = false;
    void reload()
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : "Lecture impossible.");
      })
      .finally(() => {
        if (!stopped) setReady(true);
      });
    return () => {
      stopped = true;
    };
  }, [guard.loading, guard.denied]);

  async function create(event: Event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setInfo(null);
    try {
      await apiJson("/api/admin/users", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setForm({ name: "", email: "", password: "", role: "staff" });
      setInfo("Compte créé.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création impossible.");
    } finally {
      setPending(false);
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label="Lecture des comptes…" />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex flex-col gap-6">
      <Banner message={error} />
      {info ? <p class="text-sm text-success">{info}</p> : null}

      <form onSubmit={create} class="surface grid gap-3 p-5 md:grid-cols-2">
        <h2 class="font-display text-2xl font-medium md:col-span-2">Nouveau compte</h2>
        <Field label="Nom">
          <input
            class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
            required
            value={form.name}
            onInput={(e) => setForm({ ...form, name: (e.currentTarget as HTMLInputElement).value })}
          />
        </Field>
        <Field label="Email">
          <input
            class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
            type="email"
            required
            value={form.email}
            onInput={(e) => setForm({ ...form, email: (e.currentTarget as HTMLInputElement).value })}
          />
        </Field>
        <Field label="Mot de passe">
          <input
            class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
            type="password"
            minLength={8}
            required
            value={form.password}
            onInput={(e) => setForm({ ...form, password: (e.currentTarget as HTMLInputElement).value })}
          />
        </Field>
        <Field label="Rôle">
          <select
            class="select select-bordered min-h-11 w-full rounded-2xl bg-base-100"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: (e.currentTarget as HTMLSelectElement).value })}
          >
            {ROLES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <button class="btn btn-primary min-h-11 rounded-2xl md:col-span-2 md:justify-self-start" type="submit" disabled={pending}>
          {pending ? "Création…" : "Créer le compte"}
        </button>
      </form>

      <ul class="flex flex-col gap-3">
        {users.map((user) => (
          <li key={user.id} class="surface p-4">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p class="font-medium">{user.name}</p>
                <p class="text-sm text-base-content/70">{user.email}</p>
              </div>
              <span class={`status-pill ${user.disabled ? "status-pill-bad" : "status-pill-ok"}`}>
                {user.disabled ? "Désactivé" : roleLabel(user.role)}
              </span>
            </div>
            {user.createdAt ? (
              <p class="mt-2 text-xs text-base-content/45">{new Date(user.createdAt).toLocaleString("fr-FR")}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
