#!/usr/bin/env node
/**
 * Modèle « Matelas chauffant 365 (BLE) » : YAML généré (ESP32 / C3 / S3, secrets, sécurité),
 * includes livrés avec l'app (build + zip), famille de puce du manifest, modèle d'affichage.
 * Optionnel : DFESP_TEST_ESPHOME=/chemin/esphome → `esphome config` sur les 3 puces.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateEsphomeYaml, validateEsphomeYaml } from "./shared/esphome-yaml.mjs";
import { normalizeMac, matelasChipOfYaml, matelasMacOfYaml, MATELAS365_CHIPS } from "./shared/matelas365-yaml.mjs";
import { ESP_PURPOSES } from "./shared/esp-purposes.mjs";
import { baseNameFor } from "./shared/device-naming.mjs";
import { includeNames, includeFilesUsedBy, listIncludes } from "./esphome-local-components.mjs";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

process.env.DFESP_NO_COMPILER_BOOT = "1"; // pas de nettoyage ni préchauffage au chargement
const { chipFamilyOfJob } = await import("./esphome-compiler.mjs");

const gen = (extra = {}) =>
  generateEsphomeYaml({ name: "matelas365", deviceKey: "dfesp-matelas365", board: "ESP32", componentIds: ["wifi", "matelas365"], ...extra });

// Entrée « par fonction »
const purpose = ESP_PURPOSES.find((p) => p.id === "matelas365");
assert.ok(purpose, "usage matelas365 proposé dans l'assistant");
assert.deepEqual(purpose.componentIds, ["wifi", "matelas365"]);
assert.equal(baseNameFor({ componentIds: purpose.componentIds }), "matelas365", "nom proposé : matelas365");

// MAC
assert.equal(normalizeMac("aa:bb:cc:dd:ee:ff"), "AA:BB:CC:DD:EE:FF");
assert.equal(normalizeMac("AABBCCDDEEFF"), "AA:BB:CC:DD:EE:FF");
assert.equal(normalizeMac("aa-bb-cc-dd-ee-ff"), "AA:BB:CC:DD:EE:FF");
assert.equal(normalizeMac("AA:BB:CC"), null);
assert.equal(normalizeMac(""), null);

for (const chip of MATELAS365_CHIPS) {
  const y = gen({ bleChip: chip.id, bleMac: "a4:c1:38:01:02:03" });
  assert.deepEqual(validateEsphomeYaml(y), [], `${chip.id} : YAML valide`);
  assert.match(y, new RegExp(`^  board: ${chip.board}$`, "m"), `${chip.id} : carte ${chip.board}`);
  assert.match(y, /^    type: esp-idf$/m);
  assert.equal(matelasChipOfYaml(y), chip.id);
  assert.equal(matelasMacOfYaml(y), "A4:C1:38:01:02:03");
}

const y = gen();
// Nom ESPHome dérivé de la clé (unicité DevForge), adresse factice tant qu'elle est inconnue.
assert.match(y, /^  name: dfesp-matelas365$/m);
assert.match(y, /^  friendly_name: "matelas365"$/m);
assert.match(y, /mac_matelas: "00:00:00:00:00:00"/);
assert.equal(matelasMacOfYaml(y), "");
assert.equal(matelasChipOfYaml(y), "esp32");
// includes + protocole repris tel quel
assert.match(y, /^  includes:\n    - matelas365\.h$/m);
assert.match(y, /6E400002-B5A3-F393-E0A9-E50E24DCCA9E/);
assert.match(y, /mat365::frame\(cmd, b2, b3, b4, b5\)/);
assert.match(y, /find\("iBlanket"\)/, "scan BLE : nom iBlanket journalisé");
assert.match(y, /Matelas365 trouvé : %s/);
// Démarrage protégé : 2 redémarrages anormaux d'affilée → Bluetooth coupé (évite le mode sans échec, API fermée).
assert.match(y, /id\(garde_boot\) = mat365::boot_crash_count\(\);/);
assert.match(y, /if \(id\(garde_boot\) >= 2\) \{\n\s+id\(connexion_ble\)\.turn_off\(\);/);
assert.match(y, /millis\(\) > 600000UL && id\(garde_boot\) != 0\) \{ mat365::boot_stable\(\);/);
assert.match(y, /Démarrage protégé : /);
{
  const { readFileSync } = await import("node:fs");
  const h = readFileSync(new URL("../components/_includes/matelas365.h", import.meta.url), "utf8");
  assert.match(h, /RTC_NOINIT_ATTR uint32_t rtc_crashes/);
  assert.match(h, /ESP_RST_BROWNOUT/);
  assert.match(h, /r == ESP_RST_POWERON/);
}
assert.match(y, /millis\(\) - id\(trouve_log_ms\) >= 30000\) \{\n\s+ESP_LOGI\("mat365", "Matelas365 trouvé : %s/, "au plus 1 ligne « trouvé » par 30 s");
assert.match(y, /ESP_LOGV\("mat365", "Matelas365 trouvé/, "détail par annonce en VERBOSE");
assert.equal((y.match(/ESP_LOGI\("mat365", "Matelas365 trouvé/g) || []).length, 1, "aucune autre ligne INFO par annonce");
assert.match(y, /Radio matelas : %d annonces en 60 s/, "bilan 60 s conservé");
assert.doesNotMatch(y, /address_str\(\)/, "API dépréciée remplacée (address_str_to)");
// Secrets : uniquement ceux du serveur, aucun en clair
const secrets = [...y.matchAll(/:\s*!secret\s+(\w+)/g)].map((m) => m[1]).sort();
assert.deepEqual(secrets, ["api_encryption_key", "ota_password", "wifi_password", "wifi_ssid"]);
assert.doesNotMatch(y, /^\s+(password|key):\s*["']?(?!!secret)\S/m, "aucun mot de passe ni clé en clair");
assert.match(y, /^api:\n  encryption:\n    key: !secret api_encryption_key/m, "clé API chiffrée (Ajouter à Home Assistant)");
// Wi-Fi : marqueur v2 (pas de mise à jour « power_save none » proposée), light imposé par le BLE
assert.match(y, /^# devforge: wifi v2\nwifi:/m);
assert.match(y, /^  power_save_mode: light$/m);
// Wi-Fi faible : jamais de redémarrage sur perte du Wi-Fi (la chauffe et ses coupures resteraient oubliées),
// émission au maximum, roaming 802.11k/v, AP de secours tardif, pas de fast_connect (choix de la borne la plus forte).
for (const yy of [y, gen({ wifiMode: "portal" })]) {
  const w = yy.match(/\nwifi:\n[\s\S]*?\n(?=\S)/)[0];
  assert.match(w, /^  reboot_timeout: 0s$/m);
  assert.match(w, /^  output_power: 20dB$/m);
  assert.match(w, /^  enable_btm: true$/m);
  assert.match(w, /^  enable_rrm: true$/m);
  assert.match(w, /^    ap_timeout: 10min$/m);
  assert.doesNotMatch(w, /fast_connect: true/);
}
// Wi-Fi perdu, matelas non connecté : scan BLE arrêté puis repris (jamais si un arrêt de chauffe attend).
assert.match(y, /const bool couper_scan = pause_wifi && st == CS::IDLE && wifi_perdu_ms != 0 && millis\(\) - wifi_perdu_ms >= 10000;/);
assert.match(y, /trk->stop_scan\(\);/);
assert.match(y, /else if \(!pause_wifi && scan_coupe\) \{\n\s+scan_coupe = false;\n\s+trk->set_scan_continuous\(true\);\n\s+trk->start_scan_if_idle\(\);/);
assert.match(y, /pause_wifi = !wifi_ok && id\(off_pending\) < 0/, "arrêt de chauffe en attente : scan et connexion gardés");
assert.match(y, /^  reboot_timeout: 0s$/m);
assert.doesNotMatch(y, /\$\{(?!mac_matelas|svc_uuid|rx_uuid|tx_uuid|duree_max_h|marge_minuterie_min|coupure_sans_ha_min)/, "substitutions connues uniquement");
assert.doesNotMatch(y, /§/);
// Sécurité
assert.match(y, /duree_max_h: "12"/);
assert.match(y, /max_value: \$\{duree_max_h\}/);
assert.match(y, /std::min\(\(int\) \$\{duree_max_h\}, std::min\(16, hours\)\)/, "durée plafonnée");
assert.match(y, /api\.connected:/, "coupure si Home Assistant déconnecté");
assert.match(y, /coupure_sans_ha_min: "30"/);
assert.match(y, /id\(off_pending\)/, "arrêt en attente hors connexion");
assert.match(y, /Sécurité : chauffe au-delà de la durée prévue/);
assert.equal((y.match(/restore_mode: DISABLED/g) || []).length, 2, "un redémarrage de l'ESP n'envoie rien au matelas");
assert.equal((y.match(/initial_value: 1$/gm) || []).length, 4, "niveau 1 et 1 h par défaut");
assert.match(y, /Matelas en erreur \(code %d\)/, "erreur matelas → arrêt (comme l'app)");
// Détection automatique de l'adresse (aucun octet de protocole ajouté)
assert.match(y, /- id: mac_memorisee\n    type: uint64_t\n    restore_value: true/, "adresse mémorisée en flash");
assert.match(y, /if \(x\.get_name\(\) != "iBlanket"\)/, "connexion auto seulement vers un nom exactement « iBlanket »");
assert.match(y, /c\.size\(\) == 1\) \{\n\s+id\(mac_memorisee\) = c\[0\];\n\s+id\(mac_cible\) = c\[0\];\n[^\n]*\n\s+id\(matelas\)\.set_address\(c\[0\]\);/, "un seul matelas vu → retenu");
assert.match(y, /Plusieurs matelas « iBlanket » vus/, "plusieurs vus → aucune connexion, signalé");
assert.match(y, /if \(id\(matelas\)\.get_address\(\) != 0\) \{\n\s+id\(mac_manuelle\) = true;/, "adresse saisie : elle prime");
assert.match(y, /name: "Adresse du matelas"/);
assert.match(y, /name: "Détection du matelas"/);
assert.match(y, /name: "Oublier le matelas"/);
assert.match(y, /Éteignez la chauffe avant d'oublier le matelas/, "oubli refusé pendant une chauffe");
assert.match(y, /global_preferences->sync\(\)/, "écrit en flash tout de suite");
// Retours d'état exposés (aucun octet inventé : octets inconnus publiés bruts, en diagnostic)
for (const n of ["Durée remontée gauche", "Durée remontée droite", "Coupure de sécurité gauche dans", "Coupure de sécurité droite dans", "Octet 2 brut (bits de chauffe)", "Octet 4 brut (sens non confirmé)", "Octet 5 brut (sens non confirmé)", "Octet 7 brut (contrôle supposé)", "Signal Bluetooth du matelas", "Signal Wi-Fi", "Uptime", "Sécurité", "Cause du redémarrage", "Adresse IP", "Matelas en erreur"])
  assert.ok(y.includes(`name: "${n}"`), n);
assert.match(y, /id\(octet_4\)\.publish_state\(x\[4\]\);/);
assert.match(y, /id\(matelas_en_erreur\)\.publish_state\(err != 0\);/);
assert.match(y, /^debug:\n  update_interval: 600s/m, "santé : cause du redémarrage");
assert.equal((y.match(/id\(etat_securite\)\.publish_state\(/g) || []).length, 6, "sécurité : surveillance, durée, HA, erreur, attente, envoi");
// Connexion BLE automatique : active d'office au démarrage, adresse redonnée si effacée, état du lien publié
assert.match(y, /on_boot:[\s\S]*id\(matelas\)\.set_enabled\(true\);\n\s+id\(connexion_ble\)\.publish_state\(true\);/);
assert.match(y, /if \(cible != 0 && cl->enabled && cl->get_address\(\) == 0 && st == CS::IDLE && !attente && !pause_wifi\) \{\n\s+cl->set_address\(cible\);/);
assert.match(y, /name: "Lien Bluetooth du matelas"/);
assert.match(y, /Matelas introuvable : il n'émet pas/);
assert.doesNotMatch(y, /l'app Android|ni l'app|app ou téléphone/, "l'app n'est plus citée comme cause");
assert.doesNotMatch(y.split("on_connect:")[1].split("on_disconnect:")[0], /mat_|script\.execute|ble_write/, "la connexion n'envoie rien au matelas");
assert.match(y, /id\(niveau_actuel_gauche\)\.publish_state\(NAN\);/, "hors connexion : état réel inconnu");
assert.equal((y.match(/ble_client\.ble_write:/g) || []).length, 1, "une seule écriture BLE (mat_write, trames connues)");
assert.equal((y.match(/mat365::frame\(/g) || []).length, 2, "trames construites uniquement par mat_write");

// Portail captif : pas de secret Wi-Fi
const portal = gen({ wifiMode: "portal" });
assert.doesNotMatch(portal, /wifi_ssid|wifi_password/);
assert.deepEqual(validateEsphomeYaml(portal), []);

// Includes livrés avec l'app
assert.deepEqual(includeNames(y), ["matelas365.h"]);
assert.deepEqual(includeNames("esphome:\n  includes: [a.h, 'b.h']\n"), ["a.h", "b.h"]);
assert.ok(listIncludes().includes("matelas365.h"), "components/_includes/matelas365.h présent (copié dans l'image Docker)");
const files = includeFilesUsedBy(y);
assert.deepEqual(files.map((f) => f.path), ["matelas365.h"]);
assert.match(files[0].data.toString(), /namespace mat365/);
assert.deepEqual(includeFilesUsedBy("esphome:\n  includes:\n    - ../../etc/passwd\n    - inconnu.h\n"), [], "aucun chemin, seulement les fichiers livrés");

// Famille de puce du manifest (flash USB : variante exacte)
assert.equal(chipFamilyOfJob({ chip: "esp32", yaml_content: gen({ bleChip: "esp32c3" }) }), "ESP32-C3");
assert.equal(chipFamilyOfJob({ chip: "esp32", yaml_content: gen({ bleChip: "esp32s3" }) }), "ESP32-S3");
assert.equal(chipFamilyOfJob({ chip: "esp32", yaml_content: y }), "ESP32");
assert.equal(chipFamilyOfJob({ chip: "esp8266", yaml_content: "esp8266:\n  board: d1_mini\n" }), "ESP8266");
const { sameChipFamily } = await loadWebLib("esphome-flash");
assert.equal(sameChipFamily("ESP32", "ESP32"), true);
assert.equal(sameChipFamily("ESP32-C3", "ESP32-C3"), true);
assert.equal(sameChipFamily("ESP32-S3", "ESP32"), false, "S3 branché, firmware ESP32 classique : refusé");
assert.equal(sameChipFamily("ESP32", "ESP32-C3"), false);
assert.equal(sameChipFamily("ESP8266", "ESP8266"), true);
assert.equal(sameChipFamily("ESP32", "ESP8266"), false);

// Modèle d'affichage
const { planDevice, blanketZone } = await loadWebLib("device-templates");
let k = 0;
const ent = (domain, name, extra = {}) => ({ key: ++k, domain, objectId: name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_"), name, unit: "", deviceClass: "", category: "", ...extra });
const entities = [
  ent("switch", "Chauffe gauche"),
  ent("switch", "Chauffe droite"),
  ent("number", "Niveau gauche"),
  ent("number", "Durée gauche (consigne)", { unit: "h" }),
  ent("sensor", "Niveau actuel gauche"),
  ent("sensor", "Durée gauche", { unit: "h" }),
  ent("button", "Tout éteindre"),
  ent("button", "Assainissement (5 h)"),
  ent("binary_sensor", "Matelas connecté", { deviceClass: "connectivity" }),
  ent("switch", "Connexion BLE", { category: "config" }),
  ent("sensor", "Code erreur", { category: "diagnostic" }),
  ent("text_sensor", "Adresse du matelas"),
  ent("text_sensor", "Détection du matelas"),
  ent("button", "Oublier le matelas"),
];
const plan = planDevice(entities, ["ble_client", "template", "switch", "number"]);
assert.equal(plan.sections[0].template.id, "heated_blanket");
assert.equal(plan.sections[0].template.view, "blanket");
assert.equal(plan.sections[0].entities.length, 12, "chauffe, niveaux, durées, commandes, connexion, adresse et détection");
assert.deepEqual(plan.health.map((e) => e.name).sort(), ["Code erreur", "Connexion BLE"]);
assert.equal(blanketZone(entities[0]), "left");
assert.equal(blanketZone(entities[1]), "right");
assert.equal(blanketZone(entities[6]), "controls");
// Rôles de la page « Matelas chauffant » : chaque entité du YAML trouve sa place
const { blanketRole, blanketMismatch } = await loadWebLib("device-templates");
const roles = Object.fromEntries(
  [
    ["switch", "Chauffe gauche"],
    ["switch", "Connexion BLE"],
    ["number", "Niveau droite"],
    ["number", "Durée gauche (consigne)"],
    ["sensor", "Niveau actuel gauche"],
    ["sensor", "Durée remontée droite"],
    ["sensor", "Durée gauche"],
    ["sensor", "Coupure de sécurité gauche dans"],
    ["sensor", "Octet 4 brut (sens non confirmé)"],
    ["sensor", "Code erreur"],
    ["sensor", "Signal Bluetooth du matelas"],
    ["binary_sensor", "Matelas connecté"],
    ["binary_sensor", "Matelas en erreur"],
    ["text_sensor", "Adresse du matelas"],
    ["text_sensor", "Adresse IP"],
    ["text_sensor", "Détection du matelas"],
    ["text_sensor", "Sécurité"],
    ["text_sensor", "Lien Bluetooth du matelas"],
    ["text_sensor", "Erreur Bluetooth"],
    ["button", "Tout éteindre"],
    ["button", "Assainissement (5 h)"],
    ["button", "Oublier le matelas"],
    ["button", "Test Bluetooth seul (Wi-Fi coupé 60 s)"],
    ["text_sensor", "Résultat du test Bluetooth seul"],
    ["sensor", "Meilleur autre appareil Bluetooth"],
    ["sensor", "Annonces du matelas par minute"],
  ].map(([d, n]) => [n, blanketRole(ent(d, n))]),
);
assert.deepEqual(roles, {
  "Chauffe gauche": "heat",
  "Connexion BLE": "ble_link",
  "Niveau droite": "level_set",
  "Durée gauche (consigne)": "duration_set",
  "Niveau actuel gauche": "level_real",
  "Durée remontée droite": "duration_real",
  "Durée gauche": "duration_real",
  "Coupure de sécurité gauche dans": "safety_timer",
  "Octet 4 brut (sens non confirmé)": "other",
  "Code erreur": "error_code",
  "Matelas connecté": "connected",
  "Matelas en erreur": "error_flag",
  "Adresse du matelas": "address",
  "Adresse IP": "other",
  "Détection du matelas": "detection",
  "Sécurité": "safety",
  "Lien Bluetooth du matelas": "link_state",
  "Signal Bluetooth du matelas": "rssi",
  "Erreur Bluetooth": "ble_error",
  "Tout éteindre": "off_all",
  "Assainissement (5 h)": "sanitize",
  "Oublier le matelas": "forget",
  "Test Bluetooth seul (Wi-Fi coupé 60 s)": "ble_test",
  "Résultat du test Bluetooth seul": "ble_test_result",
  "Meilleur autre appareil Bluetooth": "other",
  "Annonces du matelas par minute": "other",
});
assert.equal(blanketMismatch(3, 2, true), true, "écart consigne / réel");
assert.equal(blanketMismatch(3, 3, true), false);
assert.equal(blanketMismatch(3, 2, false), false, "zone éteinte : pas d'écart");
assert.equal(blanketMismatch(3, null, true), false, "réel inconnu : pas d'écart affiché");
// Sans ble_client : aucun effet sur les autres appareils
assert.ok(!planDevice([ent("switch", "Relais")], ["gpio"]).sections.some((s) => s.template.id === "heated_blanket"));

// Échecs de connexion : attente croissante (5→60 s), adresse retirée pendant l'attente, aucune trame envoyée
{
  const yy = gen({});
  const veille = yy.match(/struct VeilleBle[\s\S]*?\n\s+\};\n/)?.[0] || "";
  assert.ok(veille, "nœud de veille des événements GATT");
  assert.match(veille, /std::min<uint32_t>\(60000, 5000u << std::min\(n - 1, 4\)\)/, "attente 5, 10, 20, 40, 60 s");
  assert.match(veille, /id\(matelas\)\.set_address\(0\);/, "pause : plus de tentative avant l'échéance");
  assert.ok(!/ble_write|mat_heat|mat_write|script\.execute|\.execute\(/.test(veille), "la veille n'envoie rien au matelas");
  assert.match(yy, /id\(matelas\)\.register_ble_node\(&veille\);/);
  assert.match(yy, /mat365::ble_tx_power_p9\(\)/, "puissance d'émission +9 dBm");
  assert.match(yy, /Signal faible \(" \+ to_string\(id\(ble_rssi\)\) \+ " dBm\), trop juste pour se connecter : placez la carte "\n\s+"près du boîtier de commande du matelas/);
  assert.match(yy, /meilleur autre appareil %d dBm/, "repère antenne : meilleur autre appareil");
  assert.match(veille, /n >= 10 \? 600000u :/, "après 10 échecs : 10 min entre deux essais");
  // Test « Bluetooth seul » : Wi-Fi coupé au plus 60 s puis toujours rallumé, refusé pendant une chauffe, rien envoyé.
  const testBle = yy.match(/- id: mat_test_ble_seul[\s\S]*?\n  # Publie l'adresse/)?.[0] || "";
  assert.ok(testBle, "script test Bluetooth seul");
  assert.match(testBle, /heat_since_l\) != 0 \|\| id\(heat_since_r\) != 0\) refus = "chauffe en cours/);
  assert.match(testBle, /- wifi\.disable:\n\s+- wait_until:[\s\S]*?timeout: 60s\n\s+- wifi\.enable:/);
  assert.ok(!/ble_write|mat_heat|mat_write|mat_off|script\.execute/.test(testBle), "le test n'envoie rien au matelas");
  assert.match(yy, /!id\(diag_actif\) && wifi::global_wifi_component->is_disabled\(\)/, "filet : Wi-Fi rallumé hors test");
  assert.match(yy, /name: "Test Bluetooth seul \(Wi-Fi coupé 60 s\)"/);
  assert.match(yy, /name: "Résultat du test Bluetooth seul"/);
  assert.match(yy, /name: "Meilleur autre appareil Bluetooth"/);
  assert.match(yy, /const bool pause_wifi = !wifi_ok && id\(off_pending\) < 0 && !id\(diag_actif\);/, "Wi-Fi perdu : BLE en pause sauf arrêt en attente");
  assert.match(yy, /st == CS::IDLE && !attente && !pause_wifi\)/);
  assert.match(yy, /get_remote_addr_type\(\) == BLE_ADDR_TYPE_RANDOM/, "type d'adresse dans le journal d'échec");
  assert.match(yy, /interval: 320ms\n\s+window: 320ms\n\s+connection_scan_window: 30ms/, "paramètres de scan documentés ESPHome 2026.10");
  assert.match(yy, /id\(ble_rssi\) = frais \? \(3 \* id\(ble_rssi\) \+ r - 2\) \/ 4 : r;/, "RSSI lissé");
  assert.match(yy, /id\(ble_rssi\) < -85/);
  assert.match(yy, /name: "Erreur Bluetooth"/);
  assert.match(yy, /id: rssi_matelas\n\s+name: "Signal Bluetooth du matelas"/);
}
// OTA : Bluetooth en pause pendant l'envoi (aucune tentative de connexion), repris après une erreur.
{
  const yy = gen({});
  const ota = yy.match(/\nota:\n[\s\S]*?\n(?=\S)/)?.[0] || "";
  assert.match(ota, /on_begin:[\s\S]*id\(ota_en_cours\) = true;[\s\S]*id\(matelas\)\.set_enabled\(false\);/);
  assert.match(ota, /on_error:[\s\S]*id\(matelas\)\.set_enabled\(id\(connexion_ble\)\.state\);/);
  assert.match(ota, /on_abort:/);
  assert.ok(!/ble_write|mat_heat|script\.execute|\.execute\(/.test(ota), "l'OTA n'envoie rien au matelas");
  assert.match(yy, /using CS = esp32_ble_tracker::ClientState;\n\s+if \(id\(ota_en_cours\)\) return;/, "surveillance muette pendant l'OTA");
}
// Diagnostic radio de la fiche (capteurs récents, sinon journaux des anciens firmwares)
{
  const { blanketRadio } = await loadWebLib("device-templates");
  const logs = [
    { message: "Matelas365 trouvé : E3:FB:94:08:38:BE (nom 'iBlanket', RSSI -94)" },
    { message: "W (2802913) BT_HCI: hcif disc complete: hdl 0x0, rsn 0x3e dev_find 1" },
    { message: "[0] [E3:FB:94:08:38:BE] Connection open error, status=133" },
  ];
  assert.deepEqual(blanketRadio({ logs }), { rssi: -94, reason: "0x3e", status: 133, weak: true });
  assert.deepEqual(blanketRadio({ rssi: -70, error: "aucune", logs }), { rssi: -70, reason: "0x3e", status: 133, weak: false });
  assert.deepEqual(blanketRadio({ rssi: -88, error: "rsn 0x08 status -1 (1 échecs d'affilée)" }), { rssi: -88, reason: "0x08", status: null, weak: true });
  assert.deepEqual(blanketRadio({}), { rssi: null, reason: null, status: null, weak: false });
  // « Found device » est journalisé pour tous les appareils : seul celui du matelas compte.
  const voisins = [{ message: "Found device E3:FB:94:08:38:BE RSSI=-70" }, { message: "Found device 11:22:33:44:55:66 RSSI=-96" }];
  assert.equal(blanketRadio({ logs: voisins, mac: "E3:FB:94:08:38:BE" }).rssi, -70);
  assert.equal(blanketRadio({ logs: voisins }).rssi, null, "sans adresse connue : pas de RSSI d'un voisin");
}
// Mise à jour du modèle avant OTA : nom, puce, adresse, Wi-Fi et sécurité conservés
{
  const { generateMatelas365Yaml, refreshMatelas365Yaml } = await loadWebLib("matelas365-yaml");
  const cur = generateMatelas365Yaml({ name: "Matelas365", esphomeName: "matelas365", chip: "esp32c3", mac: "E3:FB:94:08:38:BE" }).replace('duree_max_h: "12"', 'duree_max_h: "8"');
  assert.equal(refreshMatelas365Yaml(cur), cur, "modèle à jour : rien à changer");
  const old = cur.replace(/\n\s+- id: ble_rssi[\s\S]*?(?=\n\s+- id: ble_statut)/, "");
  assert.notEqual(old, cur);
  assert.equal(refreshMatelas365Yaml(old), cur, "ancien YAML → dernier modèle, réglages gardés");
  assert.equal(refreshMatelas365Yaml("esphome:\n  name: x\n"), null, "autre appareil : jamais régénéré");
}

// Optionnel : validation ESPHome réelle
const esphome = process.env.DFESP_TEST_ESPHOME;
if (esphome && existsSync(esphome)) {
  for (const chip of MATELAS365_CHIPS) {
    const dir = mkdtempSync(join(tmpdir(), `m365-${chip.id}-`));
    const text = gen({ bleChip: chip.id });
    writeFileSync(join(dir, "config.yaml"), text);
    for (const f of includeFilesUsedBy(text)) writeFileSync(join(dir, f.path), f.data);
    writeFileSync(join(dir, "secrets.yaml"), 'wifi_ssid: "t"\nwifi_password: "testtest1"\napi_encryption_key: "pH6S0cR4z3Gm6zXQ5vQ0lq7nqfV9oCzv3yW5Z8K1q2Y="\nota_password: "otaotaota"\n');
    execFileSync(esphome, ["config", join(dir, "config.yaml")], { stdio: "ignore" });
    console.log(`  esphome config ${chip.label} : OK`);
  }
}

console.log("matelas365 : OK");
