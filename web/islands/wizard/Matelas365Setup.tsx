/** @jsxImportSource preact */
/**
 * Étape « matériel » du modèle Matelas chauffant 365 (BLE) : pas de câblage, seulement la puce
 * (ESP32 / C3 / S3, Bluetooth requis) et l'adresse BLE du matelas, avec l'aide pour la trouver.
 */
import { Bluetooth, ShieldAlert } from "lucide-preact";
import {
  MATELAS365_CHIPS,
  normalizeMac,
  type Matelas365Chip,
} from "../../lib/matelas365-yaml";
import { t } from "../../i18n";

/** Ligne exacte écrite par le firmware (journal ESPHome), non traduite. */
const LOG_LINE = "Matelas365 trouvé : XX:XX:XX:XX:XX:XX (nom 'iBlanket')"; // i18n-ignore

export function matelasMacError(mac: string): string | null {
  return mac.trim() && !normalizeMac(mac) ? t("matelas365.mac_invalid") : null;
}

export function Matelas365Setup({
  chip,
  mac,
  onChip,
  onMac,
}: {
  chip: Matelas365Chip;
  mac: string;
  onChip: (c: Matelas365Chip) => void;
  onMac: (m: string) => void;
}) {
  const macError = matelasMacError(mac);
  return (
    <div class="flex flex-col gap-5" data-testid="matelas365-setup">
      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-sm font-semibold">
          {t("matelas365.chip_label")}
        </legend>
        <div class="flex flex-wrap gap-2">
          {MATELAS365_CHIPS.map((c) => (
            <button
              key={c.id}
              type="button"
              class={`btn min-h-12 rounded-2xl ${chip === c.id ? "btn-primary" : "btn-outline"}`}
              aria-pressed={chip === c.id}
              onClick={() => onChip(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <p class="text-xs text-base-content/60">{t("matelas365.chip_hint")}</p>
      </fieldset>

      <label class="flex flex-col gap-1.5 text-sm">
        <span class="font-medium">{t("matelas365.mac_label")}</span>
        <input
          class={`input input-bordered min-h-12 w-full rounded-2xl font-mono uppercase ${macError ? "input-error" : ""}`}
          type="text"
          inputMode="text"
          autoComplete="off"
          spellcheck={false}
          placeholder="AA:BB:CC:DD:EE:FF"
          value={mac}
          aria-invalid={Boolean(macError)}
          onInput={(e) => onMac((e.currentTarget as HTMLInputElement).value)}
          data-testid="matelas365-mac"
        />
        <span
          class={`text-xs ${macError ? "text-error" : "text-base-content/60"}`}
        >
          {macError || t("matelas365.mac_hint")}
        </span>
      </label>

      <details
        class="rounded-2xl border border-base-300 p-4"
        open={!mac.trim()}
      >
        <summary class="flex cursor-pointer items-center gap-2 text-sm font-semibold">
          <Bluetooth size={16} aria-hidden="true" />{" "}
          {t("matelas365.find_mac_title")}
        </summary>
        <ol class="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-base-content/75">
          <li>{t("matelas365.find_mac_1")}</li>
          <li>{t("matelas365.find_mac_2")}</li>
          <li>
            {t("matelas365.find_mac_3")}{" "}
            <code class="break-all rounded bg-base-200 px-1">{LOG_LINE}</code>
          </li>
          <li>{t("matelas365.find_mac_4")}</li>
        </ol>
      </details>

      <div
        class="flex gap-3 rounded-2xl border border-warning/40 bg-warning/5 p-4 text-sm"
        role="note"
      >
        <ShieldAlert
          class="mt-0.5 h-5 w-5 shrink-0 text-warning"
          aria-hidden="true"
        />
        <div class="flex flex-col gap-1">
          <p class="font-semibold">{t("matelas365.safety_title")}</p>
          <p class="text-base-content/75">{t("matelas365.safety_detail")}</p>
        </div>
      </div>
    </div>
  );
}
