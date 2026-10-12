// Généré par scripts/build-shared.mjs depuis web/lib/build-progress.ts — ne pas modifier à la main.
import { t, formatFixed } from "./i18n/index.mjs";
/** Ordre réel d'ESPHome : la génération du code précède la préparation de la toolchain. */
export const COMPILE_PHASES = [
    { id: "config", label: t("buildProgress.reading_validating_config"), weight: 3 },
    { id: "external", label: t("buildProgress.external_components"), weight: 2 },
    { id: "codegen", label: t("buildProgress.code_generation"), weight: 3 },
    { id: "toolchain", label: t("buildProgress.preparing_tools"), weight: 17 },
    { id: "compile", label: t("buildProgress.c_compilation"), weight: 60 },
    { id: "link", label: t("buildProgress.linking"), weight: 7 },
    { id: "firmware", label: t("buildProgress.creating_firmware"), weight: 8 },
    { id: "done", label: t("common.done"), weight: 0 },
];
// ---------------------------------------------------------------- nettoyage des logs
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-Z\\-_]/g;
export function stripAnsi(text) {
    return text.replace(ANSI, "");
}
/** Ligne de progression « écrasable » : on n'en garde que la dernière d'une série. */
function progressKind(line) {
    if (/^\[\d+\/\d+\]\s/.test(line))
        return "ninja";
    if (/^(Downloading|Unpacking)\b.*(\d+%|\.\.\.)/.test(line))
        return "pkg";
    if (/^Compiling \.(pio|pioenvs)\//.test(line))
        return "pio";
    return null;
}
/**
 * Logs bruts → lignes lisibles : sans séquences ANSI, retours chariot résolus (on garde l'état final
 * de la ligne), séries de lignes de progression regroupées en une seule ligne mise à jour.
 */
export function cleanBuildLog(raw, maxLines = 600) {
    const out = [];
    let lastKind = null;
    let pioCount = 0;
    let inPromo = false;
    for (const physical of stripAnsi(String(raw || "")).split("\n")) {
        const segments = physical.split("\r").map((s) => s.trimEnd()).filter((s) => s.trim());
        for (const segRaw of segments.length > 1 ? [segments[segments.length - 1]] : segments) {
            let line = segRaw.trimEnd();
            // « Downloading 0% 10% 20% 30% » (PlatformIO sans terminal) → dernier pourcentage.
            const steps = line.match(/^(Downloading|Unpacking)((?:\s+\d+%)+)\s*$/);
            if (steps)
                line = `${steps[1]} ${steps[2].trim().split(/\s+/).pop()}`;
            if (/^\*{20,}$/.test(line)) {
                inPromo = !inPromo;
                continue;
            }
            if (inPromo)
                continue;
            const kind = progressKind(line);
            if (kind === "pio") {
                pioCount += 1;
                line = `${line}  (${t("buildProgress.files_count", { n: pioCount })})`;
            }
            if (kind && kind === lastKind && out.length)
                out[out.length - 1] = line;
            else
                out.push(line);
            lastKind = kind;
        }
        if (!segments.length && out.length && out[out.length - 1] !== "") {
            out.push("");
            lastKind = null;
        }
    }
    while (out.length && !out[out.length - 1])
        out.pop();
    return out.slice(-maxLines);
}
// ---------------------------------------------------------------- analyse
const PHASE_INDEX = Object.fromEntries(COMPILE_PHASES.map((p, i) => [p.id, i]));
const FIRST_BUILD = /Platform Manager: Installing|Tool Manager: Installing|Downloading ESP-IDF|Installing ESP-IDF|Downloading \d+ ESP-IDF tool|Installing ESP-IDF .* Python dependencies/;
/** Jalons de la préparation (fraction de phase) : ESP-IDF et PlatformIO. */
const TOOLCHAIN_STEPS = [
    /Compiling app\.\.\.|Processing \S+ \(board|Checking ESP-IDF .* framework \.\.\./,
    /Downloading ESP-IDF .* framework|Platform Manager: Installing/,
    /Installing ESP-IDF .* framework|Platform Manager: .* has been installed/,
    /Downloading \d+ ESP-IDF tool|Prefetching \d+ PlatformIO|Tool Manager: Installing/,
    /Installing (cmake|ninja|xtensa|riscv|esp-rom)|Tool Manager: .* has been installed/,
    /Checking ESP-IDF .* Python environment|Library Manager: Installing/,
    /Installing ESP-IDF .* Python dependencies|Library Manager: .* has been installed/,
    /Using cached ESP-IDF component list|Discovering available ESP-IDF components|Dependency Graph/,
    /Running cmake in directory|HARDWARE: /,
    /-- Building ESP-IDF components|-- Configuring done|-- Generating done/,
];
function memory(text, label) {
    const m = text.match(new RegExp(`^${label}:\\s*\\[[^\\]]*\\]\\s*([\\d.]+)%\\s*\\(used (\\d+) bytes from (\\d+) bytes\\)`, "m"));
    return m ? { percent: Number(m[1]), used: Number(m[2]), total: Number(m[3]) } : null;
}
/** Ligne d'erreur la plus utile (erreur C++, erreur de config ESPHome, puis repli). */
export function extractErrorLine(lines) {
    const cpp = lines.find((l) => /:\d+(?::\d+)?: (?:fatal )?error: /.test(l) || /^(?:fatal )?error: /i.test(l.trim()));
    if (cpp)
        return cpp.trim().replace(/^.*\/(?=[^/]+:\d+)/, "");
    const failedAt = lines.findIndex((l) => /^Failed config\b/.test(l));
    if (failedAt >= 0) {
        const sentence = lines.slice(failedAt + 1).find((l) => {
            const t = l.trim();
            return t.split(/\s+/).length >= 4 && !/^[\w.-]+:\s*(\[|!|$)/.test(t) && !/^-\s/.test(t);
        });
        if (sentence)
            return sentence.trim();
    }
    const esphome = [...lines].reverse().find((l) => /^ERROR\s/.test(l));
    if (esphome)
        return esphome.replace(/^ERROR\s+/, "").trim();
    const make = [...lines].reverse().find((l) => /\*\*\* \[.*\] Error \d+|ninja: build stopped|FAILED:/.test(l));
    return make ? make.trim() : null;
}
const DEFAULT_FILES = { esp8266: 240, esp32: 1170, idf: 1170, pio: 600 };
/** Analyse sans état d'une sortie (complète ou partielle). */
export function analyzeBuildLog(raw, options = {}) {
    const lines = cleanBuildLog(raw, 100000);
    const text = lines.join("\n");
    // Les séries écrasées ont disparu de `lines` : on compte sur le texte brut sans ANSI.
    const plain = stripAnsi(String(raw || ""));
    let phase = "config";
    const seen = (re) => re.test(text);
    if (seen(/external_components|Cloning into|Updating .*external|Using local external/i) && !seen(/Generating C\+\+ source/))
        phase = "external";
    if (seen(/Generating C\+\+ source/))
        phase = "codegen";
    if (seen(/Compiling app\.\.\.|Platform Manager|Tool Manager|Library Manager|Checking ESP-IDF|Processing \S+ \(board|Downloading \d+ library/))
        phase = "toolchain";
    // Compteur de fichiers : ninja « [n/N] » (total exact) ou PlatformIO « Compiling … » (total estimé).
    let files = null;
    let compiledCount = 0;
    let bestTotal = 0;
    let bestDone = 0;
    for (const m of plain.matchAll(/\[(\d+)\/(\d+)\]\s+(?:Building|Generating|Linking|Creating|Performing|Completed|No )/g)) {
        const done = Number(m[1]);
        const total = Number(m[2]);
        if (total > bestTotal) {
            bestTotal = total;
            bestDone = done;
        }
        else if (total === bestTotal && done > bestDone)
            bestDone = done;
    }
    const pioCompiled = (plain.match(/^Compiling \.(?:pio|pioenvs)\//gm) || []).length;
    if (bestTotal > 20) {
        phase = "compile";
        files = { done: bestDone, total: bestTotal, estimated: false };
        compiledCount = (plain.match(/\[\d+\/\d+\] Building/g) || []).length;
    }
    else if (pioCompiled > 0) {
        phase = "compile";
        const estimate = options.estimatedFiles && options.estimatedFiles > 0 ? options.estimatedFiles : DEFAULT_FILES[String(options.chip || "").toLowerCase()] || DEFAULT_FILES.pio;
        files = { done: pioCompiled, total: Math.max(estimate, pioCompiled), estimated: true };
        compiledCount = pioCompiled;
    }
    if (seen(/^Linking \.(?:pio|pioenvs)\/.*\.elf|Linking CXX executable .*\.elf|Linking C executable .*\.elf/m) || /Linking (?:CXX|C) executable [^\s]+\.elf/.test(plain))
        phase = "link";
    if (seen(/^RAM:\s*\[|^Building \.(?:pio|pioenvs)\/.*firmware\.bin|Creating factory\.bin|^Total image size/m))
        phase = "firmware";
    const success = seen(/Successfully compiled program/) || options.status === "success";
    if (success)
        phase = "done";
    const failed = options.status === "failed" || (!success && seen(/^Failed config\b|\[FAILED\]|^ERROR\s|ninja: build stopped/m));
    // Progression interne de la phase et détail lisible.
    let phaseProgress = 0;
    let detail = "";
    let download = null;
    if (phase === "config")
        detail = t("buildProgress.reading_yaml_validating_components");
    if (phase === "external")
        detail = t("buildProgress.bundled_custom_components");
    if (phase === "codegen")
        detail = t("buildProgress.generating_c_code");
    if (phase === "toolchain") {
        let step = 0;
        TOOLCHAIN_STEPS.forEach((re, i) => {
            if (re.test(text))
                step = i + 1;
        });
        phaseProgress = Math.min(0.95, step / TOOLCHAIN_STEPS.length);
        // Paquet en cours : dernier « Installing … » et dernier pourcentage de téléchargement.
        let name = "";
        for (const m of text.matchAll(/(?:Platform|Tool|Library) Manager: Installing (?:[\w.-]+\/)?([\w.-]+)|Installing ([\w.-]+)@|INFO Downloading (ESP-IDF [\d.]+ framework)|INFO Installing (ESP-IDF [\d.]+ (?:framework|Python dependencies))|INFO Downloading \d+ library archive\(s\): ([^\n]+)/g)) {
            name = (m[1] || m[2] || m[3] || m[4] || m[5] || "").trim();
        }
        const lastLine = lines[lines.length - 1] || "";
        const pct = /^(Downloading|Unpacking)/.test(lastLine) ? [...lastLine.matchAll(/(\d{1,3})%/g)].pop() : null;
        const downloading = /^(Downloading|Unpacking)/.test(lastLine) || /Installing|Downloading/.test(lastLine);
        if (name && downloading) {
            download = { name, percent: pct ? Number(pct[1]) : null };
            detail = t("buildProgress.downloading", { name, p1: download.percent != null ? ` — ${download.percent} %` : "" });
        }
        else if (/cmake|-- /.test(lastLine))
            detail = t("buildProgress.configuring_project_cmake");
        else if (/Checking ESP-IDF|Processing/.test(lastLine))
            detail = t("buildProgress.checking_cached_tools");
        else
            detail = name ? t("buildProgress.preparing", { name }) : t("buildProgress.preparing_tools");
    }
    if (phase === "compile" && files) {
        phaseProgress = Math.min(files.estimated ? 0.97 : 1, files.done / Math.max(1, files.total));
        // eslint-disable-next-line no-control-regex
        const current = [...plain.matchAll(/(?:\[\d+\/\d+\] Building \w+ object |^Compiling \.(?:pio|pioenvs)\/)([^\s\u001b]+)(?=[\u001b\r\n])/gm)].pop();
        const file = current ? current[1].split("/").pop().replace(/\.(obj|o)$/, "") : "";
        detail = t("buildProgress.compiling_files", { done: files.done, total: `${files.estimated ? "~" : ""}${files.total}`, file: file ? ` · ${file}` : "" });
    }
    if (phase === "link") {
        phaseProgress = 0.5;
        detail = t("buildProgress.linking_firmware");
    }
    const ram = memory(text, "RAM");
    const flash = memory(text, "Flash");
    if (phase === "firmware") {
        const marks = [ram, flash, /Creating factory\.bin|Building .*firmware\.bin/.test(text), /Created: .*ota\.bin|firmware\.bin\b.*created/i.test(text)];
        phaseProgress = marks.filter(Boolean).length / marks.length;
        detail = flash ? t("buildProgress.firmware_kb_flash", { p0: formatFixed(flash.used / 1024, 0), percent: flash.percent }) : t("buildProgress.creating_firmware_image");
    }
    if (phase === "done") {
        phaseProgress = 1;
        detail = flash ? t("buildProgress.firmware_ready_kb", { p0: formatFixed(flash.used / 1024, 0) }) : t("buildProgress.firmware_ready");
    }
    return {
        phase,
        phaseProgress,
        detail,
        download,
        files,
        compiledCount,
        firstBuild: Boolean(options.firstBuildHint) || FIRST_BUILD.test(text),
        ram,
        flash,
        errorLine: failed ? extractErrorLine(lines) : null,
        failed,
        success,
    };
}
export function weightedProgress(phase, phaseProgress, phases = COMPILE_PHASES) {
    const index = phases.findIndex((p) => p.id === phase);
    if (index < 0)
        return 0;
    const total = phases.reduce((s, p) => s + p.weight, 0) || 100;
    const before = phases.slice(0, index).reduce((s, p) => s + p.weight, 0);
    const value = ((before + phases[index].weight * Math.max(0, Math.min(1, phaseProgress))) / total) * 100;
    return phases[index].id === "done" ? 100 : Math.min(99, value);
}
/**
 * Suivi d'une compilation dans le temps (côté serveur) : garantit un pourcentage monotone et
 * estime le temps restant à partir du rythme observé.
 */
export class BuildTracker {
    options;
    startedAt;
    best = 0;
    bestPhase = 0;
    phaseStart = new Map();
    compileStart = null;
    constructor(options = {}, startedAt = Date.now()) {
        this.options = options;
        this.startedAt = startedAt;
    }
    update(raw, now = Date.now(), status = "running") {
        const a = analyzeBuildLog(raw, { ...this.options, status });
        let index = PHASE_INDEX[a.phase];
        // Une phase ne recule jamais (ex. lignes de bootloader après la compilation principale).
        if (index < this.bestPhase && status !== "failed")
            index = this.bestPhase;
        this.bestPhase = Math.max(this.bestPhase, index);
        const phase = COMPILE_PHASES[index].id;
        const sameAsAnalysis = phase === a.phase;
        const phaseProgress = sameAsAnalysis ? a.phaseProgress : 1;
        if (!this.phaseStart.has(phase))
            this.phaseStart.set(phase, now);
        const global = status === "success" || a.success ? 100 : weightedProgress(phase, phaseProgress);
        this.best = Math.max(this.best, Math.round(global * 10) / 10);
        const elapsedSec = Math.max(0, (now - this.startedAt) / 1000);
        let etaSec = null;
        if (phase === "compile" && a.files && a.files.done > 0) {
            if (!this.compileStart)
                this.compileStart = { at: now, done: a.files.done };
            const span = (now - this.compileStart.at) / 1000;
            const doneSince = a.files.done - this.compileStart.done;
            // Total exact (ninja) : rythme observé. Total estimé (PlatformIO) : seulement avec assez de recul.
            if (span > 3 && doneSince > (a.files.estimated ? 10 : 3) && !(a.files.estimated && this.options.previousDurationSec)) {
                const perFile = span / doneSince;
                etaSec = Math.round(perFile * Math.max(0, a.files.total - a.files.done) + 20);
            }
        }
        const prev = this.options.previousDurationSec;
        if (etaSec == null && prev && prev > 0 && !a.firstBuild)
            etaSec = Math.max(5, Math.round(prev - elapsedSec));
        if (etaSec == null && a.firstBuild && this.best < 25)
            etaSec = Math.max(60, 300 - Math.round(elapsedSec));
        if (etaSec == null && this.best > 4 && this.best < 100 && elapsedSec > 5) {
            etaSec = Math.round((elapsedSec * (100 - this.best)) / this.best);
        }
        if (status === "success" || status === "failed")
            etaSec = 0;
        return {
            status: status === "failed" || a.failed ? "failed" : status === "success" || a.success ? "success" : "running",
            phase,
            phaseIndex: index,
            phasesTotal: COMPILE_PHASES.length,
            phaseProgress,
            globalProgress: status === "failed" ? this.best : this.best,
            detail: sameAsAnalysis ? a.detail : COMPILE_PHASES[index].label,
            download: sameAsAnalysis ? a.download : null,
            files: a.files,
            compiledCount: a.compiledCount,
            elapsedSec: Math.round(elapsedSec),
            etaSec,
            firstBuild: a.firstBuild,
            ram: a.ram,
            flash: a.flash,
            errorLine: a.errorLine,
        };
    }
}
// ---------------------------------------------------------------- flash USB / OTA
export const FLASH_PHASES = [
    { id: "connect", label: t("buildProgress.connecting"), weight: 10 },
    { id: "erase", label: t("buildProgress.erasing"), weight: 10 },
    { id: "write", label: t("buildProgress.writing"), weight: 60 },
    { id: "verify", label: t("buildProgress.verifying"), weight: 8 },
    { id: "reboot", label: t("buildProgress.rebooting"), weight: 4 },
    { id: "online", label: t("common.online"), weight: 8 },
    { id: "done", label: t("common.done"), weight: 0 },
];
export function formatDuration(sec) {
    if (sec == null || !Number.isFinite(sec))
        return "—";
    const s = Math.max(0, Math.round(sec));
    if (s < 60)
        return `${s} s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r ? `${m} min ${String(r).padStart(2, "0")} s` : `${m} min`;
}
