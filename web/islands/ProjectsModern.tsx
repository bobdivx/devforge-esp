/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { FolderKanban, Plus, Activity } from "lucide-preact";
import { LiveTile } from "../components/LiveTile";
import { EmptyState } from "../components/EmptyState";
import { apiJson } from "../lib/spaces";

interface Project {
  id: string;
  name: string;
  description: string;
  stage: string;
  deviceCount?: number;
  onlineCount?: number;
}

export function ProjectsModern({ stage = "production" }: { stage?: string }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    try {
      const data = await apiJson<{ projects: Project[] }>(`/api/projects?stage=${stage}`);
      setProjects(data.projects || []);
    } catch (err) {
      console.error("Erreur chargement projets:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [stage]);

  if (loading) {
    return (
      <div class="flex items-center justify-center py-12">
        <span class="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  return (
    <div class="flex flex-col gap-6">
      {projects.length === 0 ? (
        <EmptyState
          illustration="projects"
          title="Aucun projet"
          description={stage === "lab" ? "Commencez par créer votre premier projet d'essai" : "Commencez par créer votre premier projet de production"}
          action={{ label: "Créer un projet", href: `/projets/nouveau?stage=${stage}` }}
        />
      ) : (
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <LiveTile
            title="Nouveau projet"
            icon={<Plus size={32} />}
            variant="add"
            href={`/projets/nouveau?stage=${stage}`}
          />

          {projects.map((project) => (
            <LiveTile
              key={project.id}
              title={project.name}
              icon={<FolderKanban size={28} />}
              href={`/projets/${project.id}`}
              status={
                project.onlineCount && project.onlineCount > 0
                  ? "online"
                  : project.deviceCount && project.deviceCount > 0
                    ? "idle"
                    : "offline"
              }
              meta={{
                value: project.deviceCount ? `${project.deviceCount} appareil(s)` : "Vide",
              }}
            >
              {project.description ? (
                <p class="text-sm text-base-content/65">{project.description}</p>
              ) : null}
              {project.onlineCount !== undefined ? (
                <div class="flex items-center gap-2 text-xs text-base-content/60">
                  <Activity size={14} />
                  <span>
                    {project.onlineCount}/{project.deviceCount || 0} en ligne
                  </span>
                </div>
              ) : null}
            </LiveTile>
          ))}
        </div>
      )}
    </div>
  );
}
