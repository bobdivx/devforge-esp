/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { apiJson, type SessionPayload } from "../lib/spaces";
import { t } from "../i18n";

function initialsOf(name: string, email: string): string {
  const source = name.trim() || email.split("@")[0] || "?";
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : source.slice(0, 2);
  return letters.toUpperCase();
}

function avatarOf(email: string): string {
  if (email.toLowerCase() === "bobdivx@gmail.com") return "https://github.com/bobdivx.png";
  return "";
}

function roleLabel(role: string): string {
  if (role === "admin") return "Admin";
  if (role === "owner") return t("accountMenu.owner");
  if (role === "staff") return t("common.team");
  return t("accountMenu.visitor");
}

export function AccountMenu() {
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let stopped = false;
    void apiJson<SessionPayload>("/api/session")
      .then((data) => {
        if (!stopped) setSession(data);
      })
      .catch(() => {
        if (!stopped) setSession({ user: null });
      });
    return () => {
      stopped = true;
    };
  }, []);

  const user = session?.user;
  if (!user) {
    return (
      <a
        class="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-base-300 bg-base-100 text-xs font-bold text-base-content/70"
        href="/connexion"
        aria-label={t("common.sign")}
      >
        ?
      </a>
    );
  }

  const photo = avatarOf(user.email);
  const initials = initialsOf(user.name, user.email);

  async function logout() {
    await apiJson("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    location.assign("/connexion");
  }

  return (
    <div class="relative shrink-0">
      <button
        type="button"
        class="grid h-9 w-9 place-items-center overflow-hidden rounded-full border border-base-300 bg-teal text-xs font-bold text-white"
        aria-label={t("accountMenu.account_of", { name: user.name })}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {photo ? (
          <img class="h-full w-full object-cover" src={photo} alt="" />
        ) : (
          initials
        )}
      </button>
      {open ? (
        <div class="absolute right-0 top-11 z-30 w-64 rounded-2xl border border-base-300 bg-base-100 p-3 shadow-lg">
          <p class="truncate font-display text-sm font-bold">{user.name}</p>
          <p class="truncate text-xs text-base-content/60">{user.email}</p>
          <p class="mt-1 text-xs font-medium text-teal">{roleLabel(user.role)}</p>
          <div class="mt-3 flex flex-col gap-1">
            {user.role === "admin" ? (
              <a class="rounded-xl px-2 py-2 text-sm hover:bg-base-200" href="/admin">
                {t("common.administration")}
              </a>
            ) : null}
            <button type="button" class="rounded-xl px-2 py-2 text-left text-sm hover:bg-base-200" onClick={logout}>
              {t("accountMenu.sign_out")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
