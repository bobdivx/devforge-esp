/**
 * Répartition des appareils entre Production et Lab : UNE seule règle, partagée par le compteur de
 * l'accueil (GET /api/dashboard, côté serveur) et les listes /prod et /lab (côté navigateur), pour
 * qu'ils concordent toujours.
 *
 * Règle : le stage d'un appareil est celui de son projet (projects.stage = "lab" → Lab, sinon
 * Production). Un appareil sans projet, ou dont le projet est inconnu, est au Lab (le serveur range
 * d'ailleurs les appareils sans projet dans « prj-lab »). En ligne : même calcul que la page Appareils.
 */
import { isDeviceOnline, type FleetDevice } from "./fleet";

export type Stage = "production" | "lab";

export interface StageProject {
  id: string;
  stage?: string | null;
}

/** GET /api/projects renvoie un tableau ; on accepte aussi la forme { projects: [...] }. */
export function normalizeProjectList<T extends StageProject = StageProject>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as { projects?: unknown }).projects)) {
    return (data as { projects: T[] }).projects;
  }
  return [];
}

export function stageOfProject(project: StageProject | undefined | null): Stage {
  return project?.stage === "lab" ? "lab" : "production";
}

export function stageOfDevice(device: Pick<FleetDevice, "projectId">, projects: StageProject[]): Stage {
  const project = device.projectId ? projects.find((p) => p.id === device.projectId) : undefined;
  return project ? stageOfProject(project) : "lab";
}

export function devicesInStage<T extends FleetDevice>(devices: T[], projects: StageProject[], stage: Stage): T[] {
  return devices.filter((device) => stageOfDevice(device, projects) === stage);
}

export interface StageSummary {
  online: number;
  offline: number;
  alerting: number;
  total: number;
}

export function stageSummary(devices: FleetDevice[], projects: StageProject[], stage: Stage, now = Date.now()): StageSummary {
  const list = devicesInStage(devices, projects, stage);
  const online = list.filter((device) => isDeviceOnline(device, now)).length;
  return { online, offline: list.length - online, alerting: list.filter((device) => device.alerting).length, total: list.length };
}
