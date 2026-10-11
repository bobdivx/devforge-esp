/** @jsxImportSource preact */
import { useState } from "preact/hooks";
import { apiJson } from "../lib/spaces";
import { Banner, Field } from "./Spaces";

interface ProjectCreateProps {
  stage?: string;
}

export function ProjectCreate({ stage = "production" }: ProjectCreateProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: Event) {
    e.preventDefault();
    setError(null);
    
    if (!name.trim()) {
      setError("Le nom est requis.");
      return;
    }

    setBusy(true);
    try {
      const project = await apiJson("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          stage,
        }),
      });
      
      // Rediriger vers la liste appropriée
      const targetUrl = stage === "lab" ? "/lab" : "/projets";
      window.location.href = targetUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de la création.");
      setBusy(false);
    }
  }

  return (
    <div class="mx-auto max-w-2xl">
      <Banner message={error} />
      
      <form class="surface p-6" onSubmit={handleSubmit}>
        <div class="flex flex-col gap-4">
          <Field label="Nom du projet" required>
            <input
              type="text"
              class="input input-bordered min-h-12 w-full rounded-2xl"
              placeholder="Ex. Production Atelier"
              value={name}
              onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
              disabled={busy}
              autoFocus
            />
          </Field>

          <Field label="Description (optionnelle)">
            <textarea
              class="textarea textarea-bordered min-h-24 w-full rounded-2xl"
              placeholder="Description courte du projet..."
              value={description}
              onInput={(e) => setDescription((e.currentTarget as HTMLTextAreaElement).value)}
              disabled={busy}
            />
          </Field>

          <div class="rounded-xl bg-base-200/70 px-4 py-3">
            <p class="text-sm">
              <strong>Type :</strong>{" "}
              {stage === "lab" ? (
                <span class="text-warning">Lab (essais et tests)</span>
              ) : (
                <span class="text-success">Production</span>
              )}
            </p>
          </div>

          <div class="flex flex-wrap gap-2 pt-2">
            <button
              type="submit"
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              disabled={busy}
            >
              {busy ? (
                <span class="loading loading-spinner loading-sm" />
              ) : (
                "Créer le projet"
              )}
            </button>
            <a
              href={stage === "lab" ? "/lab" : "/projets"}
              class="btn btn-ghost min-h-12 rounded-2xl"
            >
              Annuler
            </a>
          </div>
        </div>
      </form>
    </div>
  );
}
