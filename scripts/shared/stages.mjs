// Généré par scripts/build-shared.mjs depuis web/lib/stages.ts — ne pas modifier à la main.
/**
 * Répartition des appareils entre Production et Lab : UNE seule règle, partagée par le compteur de
 * l'accueil (GET /api/dashboard, côté serveur) et les listes /prod et /lab (côté navigateur), pour
 * qu'ils concordent toujours.
 *
 * Règle : le stage d'un appareil est celui de son projet (projects.stage = "lab" → Lab, sinon
 * Production). Un appareil sans projet, ou dont le projet est inconnu, est au Lab (le serveur range
 * d'ailleurs les appareils sans projet dans « prj-lab »). En ligne : même calcul que la page Appareils.
 */
import { isDeviceOnline } from "./fleet.mjs";
/** GET /api/projects renvoie un tableau ; on accepte aussi la forme { projects: [...] }. */
export function normalizeProjectList(data) {
    if (Array.isArray(data))
        return data;
    if (data && typeof data === "object" && Array.isArray(data.projects)) {
        return data.projects;
    }
    return [];
}
export function stageOfProject(project) {
    return project?.stage === "lab" ? "lab" : "production";
}
export function stageOfDevice(device, projects) {
    const project = device.projectId ? projects.find((p) => p.id === device.projectId) : undefined;
    return project ? stageOfProject(project) : "lab";
}
export function devicesInStage(devices, projects, stage) {
    return devices.filter((device) => stageOfDevice(device, projects) === stage);
}
export function stageSummary(devices, projects, stage, now = Date.now()) {
    const list = devicesInStage(devices, projects, stage);
    const online = list.filter((device) => isDeviceOnline(device, now)).length;
    return { online, offline: list.length - online, alerting: list.filter((device) => device.alerting).length, total: list.length };
}
