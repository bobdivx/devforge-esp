/** @jsxImportSource preact */
import { FolderKanban, Plus } from "lucide-preact";
import { useEffect, useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { AppTile, Banner, Field, Loading, Locked, useGuard } from "./Spaces";

interface Project {
  id: string;
  name: string;
  description: string;
  stage?: string;
  deviceCount: number;
  onlineCount: number;
  createdAt: string;
}

export function Projects({ stage = "production" }: { stage?: "production" | "lab" }) {
  const guard = useGuard(stage === "lab" ? "flotte" : "projets");
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [pending, setPending] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  async function reload() {
    const list = await apiJson<Project[]>(`/api/projects?stage=${stage}`);
    setProjects(list);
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
    try {
      await apiJson("/api/projects", {
        method: "POST",
        body: JSON.stringify({ name, description, stage }),
      });
      setName("");
      setDescription("");
      setShowCreate(false);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création impossible.");
    } finally {
      setPending(false);
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label="Lecture des projets…" />;
  if (guard.denied) return <Locked space="projets" />;

  return (
    <div class="flex flex-col gap-5">
      <Banner message={error} />
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-sm text-base-content/65">
          {projects.length === 0
            ? stage === "lab"
              ? "Le lab est vide."
              : "Aucune installation en production."
            : `${projects.length} projet${projects.length > 1 ? "s" : ""}`}
        </p>
        <button class="btn btn-primary min-h-11 rounded-2xl" type="button" onClick={() => setShowCreate((v) => !v)}>
          <Plus size={18} aria-hidden="true" />
          Nouveau projet
        </button>
      </div>

      {showCreate ? (
        <form onSubmit={create} class="surface grid gap-3 p-4 sm:grid-cols-2">
          <Field label="Nom">
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              required
              value={name}
              onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <Field label="Description">
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              value={description}
              onInput={(e) => setDescription((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <button class="btn btn-primary min-h-11 rounded-2xl sm:col-span-2 sm:justify-self-start" type="submit" disabled={pending}>
            {pending ? "Création…" : "Créer"}
          </button>
        </form>
      ) : null}

      <div class="tile-grid">
        {projects.map((project) => (
          <AppTile
            key={project.id}
            tile={{
              href: `/appareils?projet=${encodeURIComponent(project.id)}`,
              title: project.name,
              hint: project.description || (stage === "lab" ? "Essais" : "Production"),
            }}
            status={
              project.deviceCount === 0
                ? "Aucun appareil"
                : `${project.onlineCount}/${project.deviceCount} en ligne`
            }
            tone={project.onlineCount > 0 ? "ok" : project.deviceCount > 0 ? "warn" : "muted"}
          />
        ))}
        {projects.length === 0 ? (
          <div class="hub-tile" aria-disabled="true">
            <span class="hub-tile-icon bg-amber-soft text-amber">
              <FolderKanban size={22} strokeWidth={1.9} aria-hidden="true" />
            </span>
            <span class="mt-auto block w-full">
              <span class="block font-display text-base font-bold">Aucun projet</span>
              <span class="mt-0.5 block text-xs text-base-content/55">
                {stage === "lab" ? "Les cartes flashées arrivent ici" : "Créez un site ou une installation"}
              </span>
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
