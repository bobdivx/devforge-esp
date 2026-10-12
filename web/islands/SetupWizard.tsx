/** @jsxImportSource preact */
import { Shield } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { Banner, Field } from "./Spaces";
import { t } from "../i18n";

export function SetupGate() {
  const [message, setMessage] = useState(t("common.getting_ready"));

  useEffect(() => {
    let stopped = false;
    void (async () => {
      try {
        const setup = await apiJson<{ needed: boolean }>("/api/setup");
        if (stopped) return;
        if (setup.needed) {
          location.replace("/demarrage");
          return;
        }
        const session = await apiJson<{ user: unknown | null }>("/api/session");
        if (stopped) return;
        location.replace(session.user ? "/accueil" : "/connexion");
      } catch {
        if (!stopped) setMessage(t("setupWizard.service_unavailable_check_turso_then"));
      }
    })();
    return () => {
      stopped = true;
    };
  }, []);

  return (
    <div class="auth-shell enter">
      <p class="text-sm text-base-content/60">{message}</p>
    </div>
  );
}

export function SetupWizard() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let stopped = false;
    void apiJson<{ needed: boolean }>("/api/setup")
      .then((setup) => {
        if (stopped) return;
        if (!setup.needed) location.replace("/connexion");
        else setChecking(false);
      })
      .catch(() => {
        if (!stopped) {
          setError(t("setupWizard.couldn_t_reach_api"));
          setChecking(false);
        }
      });
    return () => {
      stopped = true;
    };
  }, []);

  async function submit(event: Event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await apiJson("/api/setup/admin", {
        method: "POST",
        body: JSON.stringify({ name, email, password }),
      });
      location.assign("/accueil");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldn_t_create"));
      setPending(false);
    }
  }

  if (checking) {
    return (
      <div class="auth-shell enter">
        <p class="text-sm text-base-content/60">{t("setupWizard.checking")}</p>
      </div>
    );
  }

  return (
    <div class="auth-shell enter">
      <div class="flex items-center gap-2.5">
        <span class="grid h-10 w-10 place-items-center rounded-2xl bg-teal-soft font-display text-sm font-bold text-teal">
          DF
        </span>
        <span class="font-display text-2xl font-bold tracking-tight">DevForgeESP</span>
      </div>
      <section class="auth-card wizard-panel" aria-labelledby="setup-title">
        <div class="mb-5 flex items-start gap-3">
          <span class="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-teal-soft text-teal">
            <Shield size={22} aria-hidden="true" />
          </span>
          <header>
            <p class="page-kicker">{t("setupWizard.first_sign")}</p>
            <h1 id="setup-title" class="font-display text-2xl font-bold tracking-tight">
              {t("setupWizard.create_admin_account")}
            </h1>
            <p class="mt-1 text-sm text-base-content/65">
              {t("setupWizard.just_once_account_manages_platform")}
            </p>
          </header>
        </div>
        <Banner message={error} />
        <form onSubmit={submit} class="mt-4 flex flex-col gap-3.5">
          <Field label={t("setupWizard.your_name")}>
            <input
              class="input input-bordered min-h-12 w-full rounded-2xl"
              required
              autoComplete="name"
              value={name}
              onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <Field label="Email">
            <input
              class="input input-bordered min-h-12 w-full rounded-2xl"
              type="email"
              required
              autoComplete="username"
              value={email}
              onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <Field label={t("setupWizard.password_8_characters_min")}>
            <input
              class="input input-bordered min-h-12 w-full rounded-2xl"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <button class="btn btn-primary min-h-12 w-full rounded-2xl text-base" type="submit" disabled={pending}>
            {pending ? t("common.creating") : t("setupWizard.create_my_admin_account")}
          </button>
        </form>
      </section>
    </div>
  );
}
