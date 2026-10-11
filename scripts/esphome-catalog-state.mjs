/**
 * État d'import du catalogue ESPHome
 * Partagé entre le serveur et les workers d'import
 */

let importState = {
  status: "idle", // idle | importing | completed | error
  progress: 0,
  total: 0,
  devicesImported: 0,
  componentsImported: 0,
  error: null,
  startedAt: null,
  completedAt: null,
};

export function getImportState() {
  return { ...importState };
}

export function setImportState(updates) {
  importState = { ...importState, ...updates };
}

export function resetImportState() {
  importState = {
    status: "idle",
    progress: 0,
    total: 0,
    devicesImported: 0,
    componentsImported: 0,
    error: null,
    startedAt: null,
    completedAt: null,
  };
}
