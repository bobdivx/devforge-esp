/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { apiJson, type SessionPayload } from "../lib/spaces";
import { Banner, Field } from "./Spaces";

function goNext(fallback: string) {
  const next = new URLSearchParams(location.search).get("next");
  if (next && next.startsWith("/") && !next.startsWith("//")) location.assign(next);
  else location.assign(fallback);
}

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const message = params.get("erreur");
    if (message) setError(message.replace(/[\u0000-\u001F]/g, "").slice(0, 200));
    void (async () => {
      try {
        const setup = await apiJson<{ needed: boolean }>("/api/setup");
        if (setup.needed) {
          location.replace("/demarrage");
          return;
        }
      } catch {
        /* continue */
      }
      try {
        const session = await apiJson<SessionPayload>("/api/session");
        if (session.user) goNext("/accueil");
      } catch {
        /* ignore */
      }
    })();
  }, []);

  async function submit(event: Event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      if (mode === "login") {
        await apiJson("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
      } else {
        await apiJson("/api/auth/signup", {
          method: "POST",
          body: JSON.stringify({ name, email, password }),
        });
      }
      goNext("/accueil");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action impossible.");
      setPending(false);
    }
  }

  return (
    <div class="flex flex-col gap-5">
      <Banner message={error} />
      <form onSubmit={submit} class="flex flex-col gap-3.5">
        {mode === "signup" ? (
          <Field label="Nom">
            <input
              class="input input-bordered min-h-12 w-full rounded-2xl bg-base-100"
              required
              autoComplete="name"
              value={name}
              onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
        ) : null}
        <Field label="Email">
          <input
            class="input input-bordered min-h-12 w-full rounded-2xl bg-base-100"
            type="email"
            autoComplete="username"
            required
            placeholder="vous@exemple.fr"
            value={email}
            onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
          />
        </Field>
        <Field label="Mot de passe">
          <input
            class="input input-bordered min-h-12 w-full rounded-2xl bg-base-100"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={8}
            required
            value={password}
            onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)}
          />
        </Field>
        <button class="btn btn-primary min-h-12 w-full rounded-2xl text-base" type="submit" disabled={pending}>
          {pending ? "…" : mode === "login" ? "Se connecter" : "Créer le compte"}
        </button>
      </form>
      {mode === "login" ? (
        <p class="border-t border-base-300/80 pt-4 text-center text-sm text-base-content/65">
          Pas encore de compte ?{" "}
          <a class="font-medium text-primary underline-offset-2 hover:underline" href="/inscription">
            S’inscrire
          </a>
        </p>
      ) : (
        <p class="text-center text-sm text-base-content/65">
          Déjà un compte ?{" "}
          <a class="font-medium text-primary underline-offset-2 hover:underline" href="/connexion">
            Se connecter
          </a>
        </p>
      )}
    </div>
  );
}
