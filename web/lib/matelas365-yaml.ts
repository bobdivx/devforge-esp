/**
 * Modèle prêt à l'emploi « Matelas chauffant 365 (BLE) » : pont ESPHome entre Home Assistant et la
 * nappe chauffante Le matelas 365 / Thermoclean (« iBlanket », Nordic UART en BLE).
 *
 * Protocole : rétro-ingénierie de l'app Android (trames 9 octets `41 cmd b2 b3 b4 b5 00 cks 54`,
 * helpers dans components/_includes/matelas365.h, copié dans le dossier de build par le compilateur).
 * AUCUN octet de protocole n'est ajouté ici : la sécurité côté ESP réutilise les commandes d'arrêt
 * déjà connues (mat_off), déclenchées par une minuterie locale, la perte de Home Assistant et une
 * file « arrêt en attente » quand le matelas est hors de portée.
 */
import { markerLine } from "./yaml-templates";

export type Matelas365Chip = "esp32" | "esp32c3" | "esp32s3";

/** Puces compatibles BLE (pas d'ESP8266) et carte ESPHome correspondante. */
export const MATELAS365_CHIPS: {
  id: Matelas365Chip;
  label: string;
  board: string;
}[] = [
  { id: "esp32", label: "ESP32", board: "esp32dev" },
  { id: "esp32c3", label: "ESP32-C3", board: "esp32-c3-devkitm-1" },
  { id: "esp32s3", label: "ESP32-S3", board: "esp32-s3-devkitc-1" },
];

/** Nom proposé (et nom ESPHome dérivé) pour ce modèle. */
export const MATELAS365_NAME = "matelas365";
/** Fichier inclus via `esphome: includes:` (livré avec l'app, dossier components/_includes). */
export const MATELAS365_INCLUDE = "matelas365.h";
/**
 * Adresse « vide » : détection automatique. La carte scanne, prend le seul appareil nommé exactement
 * « iBlanket », le mémorise en flash et s'y connecte (plusieurs vus → aucune connexion, signalé).
 */
export const MATELAS365_PLACEHOLDER_MAC = "00:00:00:00:00:00";

/** Adresse BLE normalisée (XX:XX:XX:XX:XX:XX, majuscules) ou null si invalide. Vide → null. */
export function normalizeMac(raw: string): string | null {
  const hex = String(raw || "")
    .trim()
    .replace(/[^0-9a-fA-F]/g, "");
  if (hex.length !== 12) return null;
  return hex.toUpperCase().match(/../g)!.join(":");
}

export interface Matelas365Input {
  /** Nom convivial (friendly_name). */
  name: string;
  /** Nom ESPHome (déjà normalisé par esphomeName). */
  esphomeName: string;
  chip?: Matelas365Chip;
  /** Adresse BLE du matelas ; vide → détection automatique (mémorisée en flash). Donnée → prime. */
  mac?: string;
  wifiMode?: "secret" | "portal";
}

/** Puce lue dans un YAML matelas (esp32.board), pour reprendre l'assistant. */
export function matelasChipOfYaml(yaml: string): Matelas365Chip {
  const board =
    String(yaml).match(
      /^esp32:\s*\n(?:[ ]+.*\n)*?[ ]+board:\s*([\w-]+)/m,
    )?.[1] || "";
  return MATELAS365_CHIPS.find((c) => c.board === board)?.id || "esp32";
}

/** Adresse lue dans un YAML matelas (substitution mac_matelas). */
export function matelasMacOfYaml(yaml: string): string {
  const mac =
    String(yaml).match(/^\s+mac_matelas:\s*["']?([0-9A-Fa-f:]{17})/m)?.[1] ||
    "";
  return mac && mac !== MATELAS365_PLACEHOLDER_MAC ? mac.toUpperCase() : "";
}

const q = (v: string) => JSON.stringify(String(v));

/** YAML ESPHome complet du pont matelas (les `§{…}` deviennent des substitutions ESPHome `${…}`). */
export function generateMatelas365Yaml(input: Matelas365Input): string {
  const chip =
    MATELAS365_CHIPS.find((c) => c.id === input.chip) || MATELAS365_CHIPS[0];
  const mac = normalizeMac(input.mac || "") || MATELAS365_PLACEHOLDER_MAC;
  const friendly = (input.name || input.esphomeName).slice(0, 60);
  const apName =
    friendly
      .replace(/[^A-Za-z0-9 _-]/g, "")
      .trim()
      .slice(0, 23) || "Matelas365";
  const wifi =
    input.wifiMode === "portal"
      ? [
          "# Portail captif : la carte ouvre son propre Wi-Fi pour choisir le réseau.", // i18n-ignore
          markerLine("wifi"),
          "wifi:",
          "  power_save_mode: light",
          "  # Signal faible (boîtier du matelas loin de la borne) : émission Wi-Fi au maximum utile, roaming vers une", // i18n-ignore
          "  # borne plus proche (802.11k/v, UniFi), et jamais de redémarrage quand le Wi-Fi tombe (défaut ESPHome 15 min) :", // i18n-ignore
          "  # un redémarrage ferait oublier à la carte la chauffe en cours et ses coupures de sécurité. Pas de fast_connect :", // i18n-ignore
          "  # le scan complet choisit la borne la plus forte. Wi-Fi de secours seulement après 10 min sans réseau.", // i18n-ignore
          "  output_power: 20dB",
          "  enable_btm: true",
          "  enable_rrm: true",
          "  reboot_timeout: 0s",
          "  ap:",
          `    ssid: ${q(`${apName} Setup`)}`,
          "    ap_timeout: 10min",
        ]
      : [
          markerLine("wifi"),
          "wifi:",
          "  ssid: !secret wifi_ssid",
          "  password: !secret wifi_password",
          "  # BLE + Wi-Fi partagent la radio : ESPHome impose « light » quand le Bluetooth est actif.", // i18n-ignore
          "  power_save_mode: light",
          "  # Signal faible (boîtier du matelas loin de la borne) : émission Wi-Fi au maximum utile, roaming vers une", // i18n-ignore
          "  # borne plus proche (802.11k/v, UniFi), et jamais de redémarrage quand le Wi-Fi tombe (défaut ESPHome 15 min) :", // i18n-ignore
          "  # un redémarrage ferait oublier à la carte la chauffe en cours et ses coupures de sécurité. Pas de fast_connect :", // i18n-ignore
          "  # le scan complet choisit la borne la plus forte. Wi-Fi de secours seulement après 10 min sans réseau.", // i18n-ignore
          "  output_power: 20dB",
          "  enable_btm: true",
          "  enable_rrm: true",
          "  reboot_timeout: 0s",
          "  ap:",
          `    ssid: ${q(`${apName} Setup`)}`,
          "    ap_timeout: 10min",
        ];
  return BODY.replace(
    "@@HEADER@@",
    [
      "# Généré par DevForgeESP — modèle « Matelas chauffant 365 (BLE) », modifiable avant compilation.",
      "# Les !secret sont fournis par le serveur au moment de la compilation (jamais stockés ici).",
      "# Protocole NON TESTÉ sur le vrai matelas : premier essai niveau bas, 1 h, en présence.",
      "#",
      "# Adresse du matelas (mac_matelas) : 00:00:00:00:00:00 = détection automatique. La carte scanne,",
      "# prend le SEUL appareil nommé exactement « iBlanket », le mémorise en flash (survit au redémarrage)",
      "# et s'y connecte. Plusieurs vus : aucune connexion, signalé dans « Détection du matelas ».",
      "# Bouton « Oublier le matelas » pour en changer. Une adresse saisie ici prime sur la détection.",
      "# Le matelas n'accepte qu'une connexion BLE à la fois (un seul appareil connecté).",
    ].join("\n"),
  )
    .replace("@@MAC@@", mac)
    .replace("@@NAME@@", input.esphomeName)
    .replace("@@FRIENDLY@@", q(friendly))
    .replace("@@BOARD@@", chip.board)
    .replace("@@WIFI@@", wifi.join("\n"))
    .replace(/§\{/g, "${");
}

const BODY = `@@HEADER@@

substitutions:
  mac_matelas: "@@MAC@@"   # 00:00:00:00:00:00 = détection automatique ; sinon adresse imposée
  svc_uuid: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"   # Nordic UART Service
  rx_uuid: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"    # écriture (ESP -> matelas)
  tx_uuid: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"    # notifications (matelas -> ESP)
  # Sécurité côté ESP (aucun octet de protocole nouveau : on renvoie l'arrêt connu de l'app)
  duree_max_h: "12"            # plafond de durée (h), consigne et chauffe lancée depuis l'app
  marge_minuterie_min: "10"    # l'ESP coupe si la chauffe dure plus que la durée + cette marge
  coupure_sans_ha_min: "30"    # coupe si Home Assistant est déconnecté depuis N min (0 = jamais)

esphome:
  name: @@NAME@@
  friendly_name: @@FRIENDLY@@
  includes:
    - matelas365.h
  on_boot:
    priority: -100
    then:
      - lambda: |-
          // Adresse donnée dans le YAML : elle prime. Sinon, celle mémorisée en flash, sinon recherche.
          // Connexion BLE active d'office : la carte se connecte seule au matelas (aucune commande de chauffe envoyée).
          id(matelas).set_enabled(true);
          id(connexion_ble).publish_state(true);
          // Démarrage protégé : après 2 redémarrages anormaux d'affilée (plantage, chien de garde, chute de tension)
          // à moins de 10 min du démarrage, le Bluetooth reste coupé. Sinon une boucle de plantages mène au mode
          // sans échec d'ESPHome (API fermée : « Carte injoignable sur le port 6053 »). Rien n'est envoyé au matelas.
          id(garde_boot) = mat365::boot_crash_count();
          if (id(garde_boot) > 0)
            ESP_LOGW("mat365", "Redémarrage anormal (%s), %d d'affilée", mat365::reset_name(), id(garde_boot));
          if (id(garde_boot) >= 2) {
            id(connexion_ble).turn_off();
            ESP_LOGW("mat365", "Démarrage protégé : Bluetooth coupé après %d redémarrages anormaux", id(garde_boot));
          }
          // Veille des échecs de connexion : raison HCI (0x3e…) et statut GATT (133…), puis attente
          // croissante avant le prochain essai (5, 10, 20, 40, 60 s) au lieu de réessayer à chaque annonce.
          struct VeilleBle : public ble_client::BLEClientNode {
            void gattc_event_handler(esp_gattc_cb_event_t ev, esp_gatt_if_t, esp_ble_gattc_cb_param_t *p) override {
              if (ev == ESP_GATTC_DISCONNECT_EVT) {
                id(ble_raison) = p->disconnect.reason;
              } else if (ev == ESP_GATTC_OPEN_EVT && p->open.status != ESP_GATT_OK && p->open.status != ESP_GATT_ALREADY_OPEN) {
                id(ble_statut) = p->open.status;
                const int n = ++id(ble_echecs);
                // Après 10 échecs d'affilée : 10 min entre deux essais (la radio reste au Wi-Fi).
                // Pendant le test « Bluetooth seul » : nouvel essai toutes les 2 s (fenêtre de 60 s).
                if (id(diag_actif)) id(diag_essais)++;
                const uint32_t att = id(diag_actif) ? 2000u : n >= 10 ? 600000u : std::min<uint32_t>(60000, 5000u << std::min(n - 1, 4));
                id(ble_reessai_ms) = (millis() + att) | 1;
                // Pause : sans adresse, le client ignore les annonces ; la surveillance la redonne à l'échéance.
                id(matelas).set_address(0);
                // Type d'adresse utilisé (repris de l'annonce) : E3:… est une adresse aléatoire statique → « random ».
                const bool aleatoire = id(matelas).get_remote_addr_type() == BLE_ADDR_TYPE_RANDOM;
                ESP_LOGW("mat365", "Connexion au matelas échouée (%d d'affilée, raison 0x%02x, statut %d, RSSI %d dBm, adresse %s) : nouvel essai dans %u s",
                         n, id(ble_raison), p->open.status, id(ble_rssi), aleatoire ? "random" : "public", (unsigned) (att / 1000));
              } else if (ev == ESP_GATTC_SEARCH_CMPL_EVT) {
                if (id(diag_actif) && id(diag_ok_ms) == 0) {
                  id(diag_essais)++;
                  id(diag_ok_ms) = (millis() - id(diag_debut)) | 1;
                }
                id(ble_echecs) = 0;
                id(ble_reessai_ms) = 0;
                this->node_state = esp32_ble_tracker::ClientState::ESTABLISHED;
              }
            }
          };
          static VeilleBle veille;
          id(matelas).register_ble_node(&veille);
          if (id(matelas).get_address() != 0) {
            id(mac_manuelle) = true;
            id(mac_cible) = id(matelas).get_address();
            id(etat_detection).publish_state("Adresse saisie (manuelle)");
          } else if (id(mac_memorisee) != 0) {
            id(matelas).set_address(id(mac_memorisee));
            id(mac_cible) = id(mac_memorisee);
            id(etat_detection).publish_state("Matelas mémorisé");
          } else {
            id(etat_detection).publish_state("Recherche d'un matelas « iBlanket »…");
          }
          id(etat_securite).publish_state("Surveillance active, aucune coupure");
      - script.execute: mat_publier_adresse

esp32:
  board: @@BOARD@@
  framework:
    type: esp-idf

# Santé de la carte : cause du dernier redémarrage (watchdog, brownout…)
debug:
  update_interval: 600s

logger:
  level: DEBUG

api:
  encryption:
    key: !secret api_encryption_key
  # Pas de redémarrage si Home Assistant n'est pas connecté (la coupure de chauffe est gérée plus bas)
  reboot_timeout: 0s

ota:
  - platform: esphome
    password: !secret ota_password
    # Pendant une mise à jour : plus aucune tentative de connexion BLE (radio laissée au Wi-Fi).
    # ESPHome arrête déjà le scan ; ici on coupe aussi le client et la reprise automatique.
    # Couper la connexion n'envoie rien au matelas (aucune trame, jamais de chauffe).
    on_begin:
      - lambda: |-
          id(ota_en_cours) = true;
          id(matelas).set_address(0);
          id(matelas).set_enabled(false);
          ESP_LOGI("mat365", "Mise à jour OTA : Bluetooth en pause");
    on_error:
      - lambda: |-
          id(ota_en_cours) = false;
          id(ble_echecs) = 0;
          id(ble_reessai_ms) = (millis() + 10000) | 1;
          id(matelas).set_enabled(id(connexion_ble).state);
          ESP_LOGW("mat365", "Mise à jour OTA interrompue : Bluetooth repris dans 10 s");
    on_abort:
      - lambda: |-
          id(ota_en_cours) = false;
          id(ble_reessai_ms) = (millis() + 10000) | 1;
          id(matelas).set_enabled(id(connexion_ble).state);

@@WIFI@@

captive_portal:

globals:
  - id: last_status          # dernière trame d'état (9 octets) reçue du matelas
    type: std::vector<uint8_t>
  - id: last_error
    type: int
    initial_value: "0"
  # Minuterie de sécurité ESP : début de chauffe (millis, 0 = éteint) et durée autorisée (h)
  - id: heat_since_l
    type: uint32_t
    initial_value: "0"
  - id: heat_since_r
    type: uint32_t
    initial_value: "0"
  - id: heat_limit_l
    type: int
    initial_value: "0"
  - id: heat_limit_r
    type: int
    initial_value: "0"
  # Arrêt demandé alors que le matelas était hors connexion (-1 = aucun, 0/1/2 = zone)
  - id: off_pending
    type: int
    initial_value: "-1"
  - id: sans_ha_min
    type: int
    initial_value: "0"
  # Détection automatique : adresse retenue, mémorisée en flash (0 = aucune)
  - id: mac_memorisee
    type: uint64_t
    restore_value: true
    initial_value: "0"
  - id: mac_manuelle          # vrai si mac_matelas est donnée dans le YAML
    type: bool
    initial_value: "false"
  - id: candidats             # adresses distinctes nommées exactement « iBlanket »
    type: std::vector<uint64_t>
  - id: premier_vu_ms         # premier « iBlanket » vu (0 = aucun) : 20 s d'écoute avant de choisir
    type: uint32_t
    initial_value: "0"
  - id: candidats_signales
    type: int
    initial_value: "0"
  # Lien BLE : adresse visée (saisie ou mémorisée, 0 = aucune) et dernière annonce vue de ce matelas
  - id: mac_cible
    type: uint64_t
    initial_value: "0"
  - id: cible_vue_ms
    type: uint32_t
    initial_value: "0"
  # Radio : dernier RSSI annoncé par le matelas (dBm, 0 = inconnu), échecs de connexion d'affilée,
  # prochain essai autorisé (attente croissante 5→60 s), dernière raison HCI et dernier statut GATT.
  - id: ble_rssi
    type: int
    initial_value: "0"
  - id: ble_rssi_ms
    type: uint32_t
    initial_value: "0"
  - id: ble_echecs
    type: int
    initial_value: "0"
  - id: ble_reessai_ms
    type: uint32_t
    initial_value: "0"
  - id: ble_raison
    type: int
    initial_value: "-1"
  - id: ble_statut
    type: int
    initial_value: "-1"
  # Annonces du matelas reçues depuis le dernier bilan (60 s), RSSI min / max sur la période.
  - id: ble_annonces
    type: int
    initial_value: "0"
  - id: ble_rssi_min
    type: int
    initial_value: "0"
  - id: ble_rssi_max
    type: int
    initial_value: "-127"
  # Meilleur RSSI d'un AUTRE appareil Bluetooth sur la même période : repère pour l'antenne de la carte.
  - id: ble_voisin_max
    type: int
    initial_value: "-127"
  # Test « Bluetooth seul » : Wi-Fi coupé 60 s pour tenter la connexion sans partage de la radio.
  - id: diag_actif
    type: bool
    initial_value: "false"
  - id: diag_debut
    type: uint32_t
    initial_value: "0"
  - id: diag_ok_ms
    type: uint32_t
    initial_value: "0"
  - id: diag_essais
    type: int
    initial_value: "0"
  - id: diag_annonces
    type: int
    initial_value: "0"
  - id: diag_rssi_min
    type: int
    initial_value: "0"
  - id: diag_rssi_max
    type: int
    initial_value: "-127"
  # Mise à jour OTA en cours : aucune reprise de connexion BLE.
  - id: ota_en_cours
    type: bool
    initial_value: "false"
  # Redémarrages anormaux d'affilée (mémoire RTC, remis à zéro après 10 min de marche ou une coupure de courant).
  - id: garde_boot
    type: int
    initial_value: "0"
  # Journal « Matelas365 trouvé » limité (~3 annonces/s) : au plus 1 ligne par 30 s, le reste en VERBOSE.
  - id: trouve_log_ms
    type: uint32_t
    initial_value: "0"
  - id: trouve_n
    type: int
    initial_value: "0"

esp32_ble_tracker:
  # Valeurs par défaut d'ESPHome 2026.10 avec le Wi-Fi (coexistence logicielle), écrites pour les figer :
  # écoute pendant tout l'intervalle (la radio est partagée avec le Wi-Fi par l'arbitre), fenêtre réduite
  # à 30 ms pendant une connexion pour laisser l'air au lien avec le matelas.
  scan_parameters:
    active: true
    interval: 320ms
    window: 320ms
    connection_scan_window: 30ms
  on_ble_advertise:
    - then:
        - lambda: |-
            if (id(mac_cible) != 0 && x.address_uint64() == id(mac_cible)) {
              id(cible_vue_ms) = millis() | 1;
              // RSSI lissé (une annonce isolée varie de ±10 dB) + statistiques sur 60 s pour le journal.
              const int r = x.get_rssi();
              const bool frais = id(ble_rssi_ms) != 0 && millis() - id(ble_rssi_ms) < 60000 && id(ble_rssi) != 0;
              id(ble_rssi) = frais ? (3 * id(ble_rssi) + r - 2) / 4 : r;
              id(ble_rssi_ms) = millis() | 1;
              id(ble_annonces)++;
              if (r < id(ble_rssi_min)) id(ble_rssi_min) = r;
              if (r > id(ble_rssi_max)) id(ble_rssi_max) = r;
              if (id(diag_actif)) {
                id(diag_annonces)++;
                if (r < id(diag_rssi_min)) id(diag_rssi_min) = r;
                if (r > id(diag_rssi_max)) id(diag_rssi_max) = r;
              }
            } else if (x.get_rssi() > id(ble_voisin_max) && x.get_rssi() < 0) {
              id(ble_voisin_max) = x.get_rssi();
            }
            if (x.get_name().find("iBlanket") == std::string::npos) return;
            char addr[MAC_ADDRESS_PRETTY_BUFFER_SIZE];
            x.address_str_to(addr);
            // Connexion automatique uniquement vers un nom EXACTEMENT « iBlanket ».
            if (x.get_name() != "iBlanket") {
              ESP_LOGD("mat365", "Ignoré : %s (nom '%s' différent de 'iBlanket')", addr, x.get_name().c_str());
              return;
            }
            // Une annonce toutes les ~300 ms : une seule ligne INFO par 30 s (nombre d'annonces depuis la
            // précédente), le détail de chaque annonce en VERBOSE. Le bilan « Radio matelas » reste toutes les 60 s.
            id(trouve_n)++;
            if (id(trouve_log_ms) == 0 || millis() - id(trouve_log_ms) >= 30000) {
              ESP_LOGI("mat365", "Matelas365 trouvé : %s (nom '%s', RSSI %d) ; %d annonce(s) depuis la ligne précédente", addr, x.get_name().c_str(), x.get_rssi(), id(trouve_n));
              id(trouve_log_ms) = millis() | 1;
              id(trouve_n) = 0;
            } else {
              ESP_LOGV("mat365", "Matelas365 trouvé : %s (RSSI %d)", addr, x.get_rssi());
            }
            if (id(mac_cible) == 0) { id(ble_rssi) = x.get_rssi(); id(ble_rssi_ms) = millis() | 1; }
            if (id(mac_manuelle) || id(mac_memorisee) != 0) return;
            uint64_t a = x.address_uint64();
            auto &c = id(candidats);
            if (std::find(c.begin(), c.end(), a) == c.end() && c.size() < 8) c.push_back(a);
            if (id(premier_vu_ms) == 0) id(premier_vu_ms) = millis() | 1;

ble_client:
  - id: matelas
    mac_address: §{mac_matelas}
    auto_connect: true
    on_connect:
      - binary_sensor.template.publish:
          id: matelas_connecte
          state: true
    on_disconnect:
      - binary_sensor.template.publish:
          id: matelas_connecte
          state: false
      - lambda: |-
          id(last_status).clear();
          // Hors connexion : l'état réel du matelas n'est plus connu (les consignes restent).
          id(niveau_actuel_gauche).publish_state(NAN);
          id(niveau_actuel_droite).publish_state(NAN);
          id(duree_gauche).publish_state(NAN);
          id(duree_droite).publish_state(NAN);

# ---------------------------------------------------------------------
# Scripts
# ---------------------------------------------------------------------
script:
  # Test « Bluetooth seul » : Wi-Fi coupé au plus 60 s, essais de connexion toutes les 2 s, résultat publié
  # au retour du Wi-Fi (capteur « Résultat du test Bluetooth seul »). Aucune trame envoyée au matelas.
  - id: mat_test_ble_seul
    mode: single
    then:
      - lambda: |-
          using CS = esp32_ble_tracker::ClientState;
          const char *refus = nullptr;
          if (id(ota_en_cours)) refus = "mise à jour en cours";
          else if (id(heat_since_l) != 0 || id(heat_since_r) != 0) refus = "chauffe en cours, éteignez d'abord";
          else if (id(mac_cible) == 0) refus = "aucun matelas détecté";
          else if (!id(matelas)->enabled) refus = "interrupteur « Connexion BLE » coupé";
          else if (id(matelas)->state() == CS::ESTABLISHED) refus = "déjà connecté au matelas";
          if (refus != nullptr) {
            id(resultat_test_ble).publish_state(std::string("Test non lancé : ") + refus);
            ESP_LOGW("mat365", "Test Bluetooth seul refusé : %s", refus);
            return;
          }
          id(diag_actif) = true;
          id(diag_debut) = millis();
          id(diag_ok_ms) = 0;
          id(diag_essais) = 0;
          id(diag_annonces) = 0;
          id(diag_rssi_min) = 0;
          id(diag_rssi_max) = -127;
          id(ble_echecs) = 0;
          id(ble_reessai_ms) = 0;
          if (id(matelas)->state() == CS::IDLE) id(matelas)->set_address(id(mac_cible));
          id(resultat_test_ble).publish_state("Test en cours : Wi-Fi coupé 60 s, la carte revient seule");
          ESP_LOGW("mat365", "Test Bluetooth seul : Wi-Fi coupé 60 s");
      - if:
          condition:
            lambda: "return id(diag_actif);"
          then:
            - delay: 1s
            - wifi.disable:
            - wait_until:
                condition:
                  lambda: "return id(diag_ok_ms) != 0;"
                timeout: 60s
            - wifi.enable:
            - lambda: |-
                id(diag_actif) = false;
                id(ble_echecs) = 0;
                id(ble_reessai_ms) = 0;
                char r[220];
                if (id(diag_ok_ms) != 0) {
                  snprintf(r, sizeof(r), "Connecté en %u s Wi-Fi coupé (%d essai(s), RSSI %d…%d dBm) : la cohabitation Wi-Fi/Bluetooth bloquait la connexion",
                           (unsigned) ((id(diag_ok_ms) + 999) / 1000), id(diag_essais), id(diag_rssi_min), id(diag_rssi_max));
                } else if (id(diag_annonces) > 0) {
                  snprintf(r, sizeof(r), "Échec même Wi-Fi coupé (%d essais, raison 0x%02x, RSSI %d…%d dBm sur %d annonces) : ce n'est pas le Wi-Fi, "
                           "c'est la radio (émetteur du matelas ou antenne de la carte)",
                           id(diag_essais), id(ble_raison) < 0 ? 0 : id(ble_raison), id(diag_rssi_min), id(diag_rssi_max), id(diag_annonces));
                } else {
                  snprintf(r, sizeof(r), "Aucune annonce du matelas en 60 s même Wi-Fi coupé (%d essais) : hors tension, hors de portée ou déjà connecté ailleurs",
                           id(diag_essais));
                }
                id(resultat_test_ble).publish_state(r);
                ESP_LOGW("mat365", "Test Bluetooth seul : %s", r);
  # Publie l'adresse utilisée (capteur « Adresse du matelas », visible dans HA et DevForge)
  - id: mat_publier_adresse
    then:
      - lambda: |-
          uint64_t a = id(matelas).get_address();
          if (a == 0) { id(adresse_matelas).publish_state("aucune"); return; }
          char buf[18];
          snprintf(buf, sizeof(buf), "%02X:%02X:%02X:%02X:%02X:%02X",
                   (unsigned) ((a >> 40) & 0xFF), (unsigned) ((a >> 32) & 0xFF), (unsigned) ((a >> 24) & 0xFF),
                   (unsigned) ((a >> 16) & 0xFF), (unsigned) ((a >> 8) & 0xFF), (unsigned) (a & 0xFF));
          id(adresse_matelas).publish_state(buf);

  # Écrit tout de suite l'adresse mémorisée en flash (après l'enregistrement du global)
  - id: mat_sauver_flash
    mode: restart
    then:
      - delay: 2s
      - lambda: "global_preferences->sync();"

  # Écrit UNE trame (file d'attente => écritures séquentielles comme l'app)
  - id: mat_write
    mode: queued
    max_runs: 12
    parameters:
      cmd: int
      b2: int
      b3: int
      b4: int
      b5: int
    then:
      - lambda: |-
          auto f = mat365::frame(cmd, b2, b3, b4, b5);
          ESP_LOGI("mat365", "TX %s", format_hex_pretty(f).c_str());
      - ble_client.ble_write:
          id: matelas
          service_uuid: §{svc_uuid}
          characteristic_uuid: §{rx_uuid}
          value: !lambda |-
            return mat365::frame(cmd, b2, b3, b4, b5);
      - delay: 400ms

  # Chauffe immédiate. zone : 0 = gauche (ou zone unique), 1 = droite, 2 = les deux
  - id: mat_heat
    mode: queued
    parameters:
      zone: int
      level: int
      hours: int
    then:
      - lambda: |-
          auto s = id(last_status);
          if (!mat365::status_ok(s)) {
            ESP_LOGW("mat365", "Aucun état reçu du matelas : chauffe ignorée");
            return;
          }
          bool dbl = mat365::is_double(s);
          if (!dbl && zone == 1) { ESP_LOGW("mat365", "Nappe 1 zone : pas de zone droite"); return; }
          int z = dbl ? zone : 0;
          int lv = std::max(1, std::min(10, level));
          int h  = std::max(1, std::min((int) §{duree_max_h}, std::min(16, hours)));
          uint8_t PL = mat365::cmd_left_power(s), SL = mat365::cmd_left_set(s);
          // Minuterie de sécurité ESP armée dès l'envoi (indépendante des notifications)
          if (z == 0 || z == 2) { id(heat_since_l) = millis() | 1; id(heat_limit_l) = h; }
          if (z == 1 || z == 2) { id(heat_since_r) = millis() | 1; id(heat_limit_r) = h; }
          // 1) mise sous tension (switchOn de l'app)
          if (z == 0 || z == 2) id(mat_write).execute(PL, 0x10, s[3], s[4], s[5]);
          if (z == 1 || z == 2) id(mat_write).execute(mat365::CMD_RIGHT_POWER, 0x01, s[3], s[4], s[5]);
          // 2) thermostat (0x11 * niveau) + durée en heures (startHeating de l'app)
          if (z == 0 || z == 2) id(mat_write).execute(SL, s[2], 17 * lv, h, s[5]);
          if (z == 1 || z == 2) id(mat_write).execute(mat365::CMD_RIGHT_SET, s[2], 17 * lv, s[4], h);

  # Arrêt. zone : 0 = gauche (ou zone unique), 1 = droite, 2 = les deux.
  # Matelas hors connexion : l'arrêt est mis en attente et envoyé dès la prochaine trame d'état.
  - id: mat_off
    mode: queued
    parameters:
      zone: int
    then:
      - lambda: |-
          auto s = id(last_status);
          if (!mat365::status_ok(s)) {
            int p = id(off_pending);
            id(off_pending) = (p < 0 || p == zone) ? zone : 2;
            ESP_LOGW("mat365", "Matelas hors connexion : arrêt (zone %d) mis en attente", zone);
            id(etat_securite).publish_state("Arrêt en attente : matelas hors connexion, envoyé dès la reconnexion");
            return;
          }
          bool dbl = mat365::is_double(s);
          if (!dbl && zone == 1) { ESP_LOGW("mat365", "Nappe 1 zone : pas de zone droite"); return; }
          int z = dbl ? zone : 0;
          uint8_t PL = mat365::cmd_left_power(s);
          int st = s[2];
          if (z == 0) id(mat_write).execute(PL, std::max(st - 16, 0), s[3], s[4], s[5]);
          else if (z == 1) id(mat_write).execute(mat365::CMD_RIGHT_POWER, std::max(st - 1, 0), s[3], s[4], s[5]);
          else {
            id(mat_write).execute(PL, 0x01, s[3], s[4], s[5]);
            id(mat_write).execute(mat365::CMD_RIGHT_POWER, 0x00, s[3], s[4], s[5]);
          }

  # Arrêt des seules zones allumées (sécurité : jamais d'octet calculé pour une zone déjà éteinte)
  - id: mat_off_heating
    mode: queued
    then:
      - lambda: |-
          auto s = id(last_status);
          if (!mat365::status_ok(s)) { id(mat_off).execute(2); return; }
          bool dbl = mat365::is_double(s);
          bool l = (s[2] & 0x10) != 0, r = dbl && (s[2] & 0x01) != 0;
          if (l && r) id(mat_off).execute(2);
          else if (l) id(mat_off).execute(0);
          else if (r) id(mat_off).execute(1);

  # Assainissement : thermostat 8 (0x88), 5 h, toutes zones (≈60 °C selon l'app)
  - id: mat_sanitize
    mode: single
    then:
      - lambda: |-
          auto s = id(last_status);
          if (!mat365::status_ok(s)) {
            ESP_LOGW("mat365", "Aucun état reçu du matelas : assainissement ignoré");
            return;
          }
          bool dbl = mat365::is_double(s);
          uint8_t PL = mat365::cmd_left_power(s), SL = mat365::cmd_left_set(s);
          id(heat_since_l) = millis() | 1; id(heat_limit_l) = 5;
          if (dbl) { id(heat_since_r) = millis() | 1; id(heat_limit_r) = 5; }
          id(mat_write).execute(PL, 0x10, s[3], s[4], s[5]);
          if (dbl) id(mat_write).execute(mat365::CMD_RIGHT_POWER, 0x01, s[3], s[4], s[5]);
          id(mat_write).execute(SL, s[2], 0x88, 5, s[5]);
          if (dbl) id(mat_write).execute(mat365::CMD_RIGHT_SET, s[2], 0x88, s[4], 5);

# ---------------------------------------------------------------------
# Sécurité côté ESP (toutes les minutes)
#  - chauffe plus longue que la durée (plafonnée à duree_max_h) + marge : arrêt
#  - Home Assistant déconnecté depuis coupure_sans_ha_min : arrêt
#  - matelas hors de portée : l'arrêt part dès la reconnexion (off_pending)
# ---------------------------------------------------------------------
interval:
  # Détection automatique : après 20 s d'écoute, un seul « iBlanket » → retenu ; plusieurs → rien.
  - interval: 5s
    then:
      - lambda: |-
          if (id(mac_manuelle) || id(mac_memorisee) != 0 || id(premier_vu_ms) == 0) return;
          if (millis() - id(premier_vu_ms) < 20000) return;
          auto &c = id(candidats);
          if (c.size() == 1) {
            id(mac_memorisee) = c[0];
            id(mac_cible) = c[0];
            id(cible_vue_ms) = millis() | 1;
            id(matelas).set_address(c[0]);
            id(etat_detection).publish_state("Matelas détecté et mémorisé");
            id(mat_publier_adresse).execute();
            id(mat_sauver_flash).execute();
            ESP_LOGI("mat365", "Matelas retenu et mémorisé : connexion automatique");
          } else if ((int) c.size() != id(candidats_signales)) {
            id(candidats_signales) = c.size();
            ESP_LOGW("mat365", "%u matelas « iBlanket » vus : aucune connexion (saisissez l'adresse dans DevForge)", (unsigned) c.size());
            id(etat_detection).publish_state("Plusieurs matelas « iBlanket » vus (" + to_string(c.size()) +
                                             ") : aucune connexion, saisissez l'adresse");
          }
  # Lien BLE : connexion automatique pilotée par l'adresse visée, reprise seule si le lien tombe.
  # Ne fait que (re)donner l'adresse au client BLE : aucune trame envoyée, jamais de chauffe.
  - interval: 5s
    then:
      - lambda: |-
          using CS = esp32_ble_tracker::ClientState;
          if (id(ota_en_cours)) return;
          auto *cl = id(matelas);
          const uint64_t cible = id(mac_cible);
          const CS st = cl->state();
          // L'adresse a été effacée par la pile BLE (échec de connexion…) : on la redonne, la connexion repart seule.
          // Puissance d'émission BLE à +9 dBm (défaut +3) : le matelas entend mieux la demande de connexion.
          static bool puissance = false;
          if (!puissance) {
            puissance = mat365::ble_tx_power_p9();
            if (puissance) ESP_LOGI("mat365", "Puissance d'émission Bluetooth : +9 dBm");
          }
          // Bilan radio toutes les 60 s : peu d'annonces = radio occupée (Wi-Fi) ou matelas qui n'émet plus ;
          // RSSI bas mais régulier = atténuation (distance, antenne, métal).
          static uint32_t bilan = 0;
          if (cible != 0 && millis() - bilan >= 60000) {
            if (bilan != 0) {
              // « Meilleur autre appareil » fort (> -70) et matelas faible : la carte capte bien, l'émetteur du
              // matelas (boîtier de commande) est loin, masqué ou peu puissant. Tout faible : antenne de la carte.
              if (id(ble_annonces) > 0)
                ESP_LOGI("mat365", "Radio matelas : %d annonces en 60 s, RSSI moyen %d dBm (min %d, max %d) ; meilleur autre appareil %d dBm",
                         id(ble_annonces), id(ble_rssi), id(ble_rssi_min), id(ble_rssi_max), id(ble_voisin_max));
              else if (st != CS::ESTABLISHED)
                ESP_LOGW("mat365", "Radio matelas : aucune annonce en 60 s (matelas connecté ailleurs, hors tension ou hors de portée)");
            }
            if (bilan != 0) {
              id(annonces_matelas).publish_state(id(ble_annonces));
              if (id(ble_voisin_max) > -127) id(rssi_voisin).publish_state(id(ble_voisin_max));
            }
            bilan = millis();
            id(ble_annonces) = 0;
            id(ble_rssi_min) = 0;
            id(ble_rssi_max) = -127;
            id(ble_voisin_max) = -127;
          }
          const bool attente = id(ble_reessai_ms) != 0 && (int32_t) (millis() - id(ble_reessai_ms)) < 0;
          // Wi-Fi perdu : plus de tentative de connexion BLE (la radio est rendue au Wi-Fi pour qu'il se reconnecte),
          // sauf si un arrêt de chauffe attend la reconnexion (sécurité d'abord). Le scan continue.
          const bool wifi_ok = wifi::global_wifi_component->is_connected();
          const bool pause_wifi = !wifi_ok && id(off_pending) < 0 && !id(diag_actif);
          // Wi-Fi perdu depuis 10 s et matelas non connecté : scan Bluetooth arrêté, toute la radio va au Wi-Fi pour
          // se reconnecter. Repris dès le retour du Wi-Fi, ou tout de suite si un arrêt de chauffe attend le matelas.
          // Matelas connecté : le lien est gardé (il sert à couper la chauffe).
          static uint32_t wifi_perdu_ms = 0;
          if (wifi_ok) wifi_perdu_ms = 0;
          else if (wifi_perdu_ms == 0) wifi_perdu_ms = millis() | 1;
          static bool scan_coupe = false;
          auto *trk = esp32_ble_tracker::global_esp32_ble_tracker;
          const bool couper_scan = pause_wifi && st == CS::IDLE && wifi_perdu_ms != 0 && millis() - wifi_perdu_ms >= 10000;
          if (couper_scan && !scan_coupe) {
            scan_coupe = true;
            trk->stop_scan();
            ESP_LOGW("mat365", "Wi-Fi perdu : scan Bluetooth arrêté pour laisser la radio au Wi-Fi");
          } else if (!pause_wifi && scan_coupe) {
            scan_coupe = false;
            trk->set_scan_continuous(true);
            trk->start_scan_if_idle();
            ESP_LOGI("mat365", "Scan Bluetooth repris");
          }
          // Filet de sécurité : hors test, le Wi-Fi n'est jamais laissé coupé.
          if (!id(diag_actif) && wifi::global_wifi_component->is_disabled()) {
            ESP_LOGW("mat365", "Wi-Fi coupé hors test : rallumage");
            wifi::global_wifi_component->enable();
          }
          static bool pause_wifi_signalee = false;
          if (pause_wifi != pause_wifi_signalee) {
            pause_wifi_signalee = pause_wifi;
            if (pause_wifi) ESP_LOGW("mat365", "Wi-Fi perdu : connexion Bluetooth en pause jusqu'au retour du Wi-Fi");
            else ESP_LOGI("mat365", "Wi-Fi revenu : connexion Bluetooth reprise");
          }
          if (pause_wifi && st == CS::IDLE && cl->get_address() != 0) cl->set_address(0);
          if (cible != 0 && cl->enabled && cl->get_address() == 0 && st == CS::IDLE && !attente && !pause_wifi) {
            cl->set_address(cible);
            ESP_LOGI("mat365", "Adresse du matelas redonnée au client BLE : reconnexion automatique");
          }
          // Signal (annonces du matelas ; connecté, il n'en émet plus : valeur du lien) et dernière erreur.
          const bool rssi_frais = id(ble_rssi_ms) != 0 && millis() - id(ble_rssi_ms) < 60000;
          if (st == CS::ESTABLISHED && !std::isnan(id(rssi_lien).state)) id(rssi_matelas).publish_state(id(rssi_lien).state);
          else if (rssi_frais) id(rssi_matelas).publish_state(id(ble_rssi));
          else if (!std::isnan(id(rssi_matelas).state)) id(rssi_matelas).publish_state(NAN);
          std::string err = "aucune";
          if (id(ble_echecs) > 0) {
            char e[96];
            snprintf(e, sizeof(e), "rsn 0x%02x status %d (%d échecs d'affilée)", id(ble_raison) < 0 ? 0 : id(ble_raison), id(ble_statut), id(ble_echecs));
            err = e;
          }
          if (id(erreur_ble).state != err) id(erreur_ble).publish_state(err);
          const bool faible = rssi_frais && id(ble_rssi) < -85;
          std::string txt;
          const bool vu = id(cible_vue_ms) != 0 && millis() - id(cible_vue_ms) < 15000;
          if (!cl->enabled && id(garde_boot) >= 2)
            txt = "Démarrage protégé : " + to_string(id(garde_boot)) + " redémarrages anormaux d'affilée (" + mat365::reset_name() +
                  ") : Bluetooth coupé. Rallumez « Connexion BLE » pour réessayer";
          else if (!cl->enabled) txt = "Connexion BLE coupée (interrupteur) : rallumez-la pour connecter le matelas";
          else if (id(diag_actif) && st != CS::ESTABLISHED) txt = "Test Bluetooth seul en cours (Wi-Fi coupé 60 s)";
          else if (pause_wifi && st != CS::ESTABLISHED) txt = "Wi-Fi perdu : connexion Bluetooth en pause";
          else if (cible == 0) txt = "En attente de détection du matelas";
          else if (st == CS::ESTABLISHED) txt = "Connecté au matelas";
          else if (st == CS::CONNECTED) txt = "Connecté, lecture des services du matelas…";
          else if (st == CS::DISCOVERED || st == CS::CONNECTING) txt = "Connexion au matelas…";
          else if (st == CS::DISCONNECTING) txt = "Déconnexion…";
          else if (st == CS::INIT) txt = "Bluetooth en démarrage…";
          else if (faible) txt = "Signal faible (" + to_string(id(ble_rssi)) + " dBm), trop juste pour se connecter : placez la carte "
                                 "près du boîtier de commande du matelas (l'émetteur), antenne dégagée, loin du métal";
          else if (attente) txt = "Connexion échouée (" + to_string(id(ble_echecs)) + " fois) : le matelas émet mais ne répond pas "
                                  "(signal trop juste ?), nouvel essai dans " +
                                  to_string((id(ble_reessai_ms) - millis()) / 1000 + 1) + " s";
          else if (vu) txt = "Matelas visible : connexion automatique en cours";
          else if (millis() < 30000) txt = "Recherche du matelas…";
          else txt = "Matelas introuvable : il n'émet pas. Vérifiez qu'il est sous tension et à portée (un seul appareil connecté à la fois)";
          if (id(lien_ble).state != txt) {
            id(lien_ble).publish_state(txt);
            ESP_LOGI("mat365", "Lien BLE : %s", txt.c_str());
          }
  - interval: 60s
    then:
      - if:
          condition:
            api.connected:
          then:
            - lambda: "id(sans_ha_min) = 0;"
          else:
            - lambda: "id(sans_ha_min) += 1;"
      - lambda: |-
          // 10 min de marche sans plantage : le compteur de redémarrages anormaux repart de zéro.
          if (millis() > 600000UL && id(garde_boot) != 0) { mat365::boot_stable(); id(garde_boot) = 0; }
      - lambda: |-
          const uint32_t marge = (uint32_t) §{marge_minuterie_min} * 60000UL;
          auto expired = [&](uint32_t since, int limit) {
            return since != 0 && (millis() - since) > (uint32_t) limit * 3600000UL + marge;
          };
          bool heating = id(heat_since_l) != 0 || id(heat_since_r) != 0;
          if (expired(id(heat_since_l), id(heat_limit_l)) || expired(id(heat_since_r), id(heat_limit_r))) {
            ESP_LOGE("mat365", "Sécurité : chauffe au-delà de la durée prévue, arrêt");
            id(etat_securite).publish_state("Coupure : chauffe au-delà de la durée prévue");
            id(mat_off_heating).execute();
          } else if (heating && §{coupure_sans_ha_min} > 0 && id(sans_ha_min) >= §{coupure_sans_ha_min}) {
            ESP_LOGE("mat365", "Sécurité : Home Assistant déconnecté depuis %d min, arrêt", id(sans_ha_min));
            id(etat_securite).publish_state("Coupure : Home Assistant déconnecté depuis " + to_string(id(sans_ha_min)) + " min");
            id(mat_off_heating).execute();
          }
          // Minutes avant la coupure de sécurité ESP (durée + marge), par côté ; vide si éteint.
          auto reste = [&](uint32_t since, int limit) -> float {
            if (since == 0) return NAN;
            uint32_t total = (uint32_t) limit * 3600000UL + marge, ecoule = millis() - since;
            return ecoule >= total ? 0.0f : (float) ((total - ecoule) / 60000UL);
          };
          id(coupure_esp_gauche).publish_state(reste(id(heat_since_l), id(heat_limit_l)));
          id(coupure_esp_droite).publish_state(reste(id(heat_since_r), id(heat_limit_r)));

# ---------------------------------------------------------------------
# Réception des notifications (état)
# ---------------------------------------------------------------------
sensor:
  - platform: ble_client
    ble_client_id: matelas
    type: characteristic
    id: code_erreur
    name: "Code erreur"
    icon: mdi:alert-circle-outline
    entity_category: diagnostic
    accuracy_decimals: 0
    service_uuid: §{svc_uuid}
    characteristic_uuid: §{tx_uuid}
    notify: true
    update_interval: never
    lambda: |-
      if (x.size() != 9) {
        ESP_LOGW("mat365", "Trame inattendue (%u octets) : %s", (unsigned) x.size(), format_hex_pretty(x).c_str());
        return NAN;
      }
      ESP_LOGD("mat365", "RX %s", format_hex_pretty(x).c_str());
      id(last_status) = x;
      id(trame_brute).publish_state(format_hex_pretty(x));
      // Octets dont le sens n'est pas confirmé : publiés bruts, en diagnostic.
      id(octet_etat).publish_state(x[2]);
      id(octet_4).publish_state(x[4]);
      id(octet_5).publish_state(x[5]);
      id(octet_7).publish_state(x[7]);
      bool dbl = (x[1] == mat365::ST_DOUBLE);
      if (x[1] == mat365::ST_SINGLE || x[1] == mat365::ST_DOUBLE)
        id(type_matelas).publish_state(dbl ? "2 zones" : "1 zone");
      else
        id(type_matelas).publish_state("inconnu (0x" + format_hex(x[1]) + ")");
      uint8_t st = x[2];
      bool on_l = (st & 0x10) != 0, on_r = dbl && (st & 0x01) != 0;
      id(chauffe_gauche).publish_state(on_l);
      id(chauffe_droite).publish_state(on_r);
      id(niveau_actuel_gauche).publish_state(x[3] >> 4);
      id(duree_gauche).publish_state(x[4]);
      if (dbl) {
        id(niveau_actuel_droite).publish_state(x[3] & 0x0F);
        id(duree_droite).publish_state(x[5]);
      }
      // Minuterie ESP : chauffe lancée ailleurs (app, bouton) -> durée remontée, plafonnée
      auto track = [&](bool on, uint32_t &since, int &limit, int reported, const char *zone) {
        if (on && since == 0) {
          since = millis() | 1;
          if (limit <= 0) limit = (reported >= 1 && reported <= §{duree_max_h}) ? reported : §{duree_max_h};
          ESP_LOGI("mat365", "Chauffe %s : arrêt de sécurité ESP après %d h (+ marge)", zone, limit);
        } else if (!on) {
          since = 0;
          limit = 0;
        }
      };
      track(on_l, id(heat_since_l), id(heat_limit_l), x[4], "gauche");
      track(on_r, id(heat_since_r), id(heat_limit_r), dbl ? x[5] : 0, "droite");
      // Arrêt demandé pendant la déconnexion : on l'envoie maintenant
      if (id(off_pending) >= 0) {
        id(off_pending) = -1;
        if (on_l || on_r) {
          ESP_LOGW("mat365", "Arrêt en attente : envoi maintenant");
          id(etat_securite).publish_state("Arrêt en attente envoyé à la reconnexion");
          id(mat_off_heating).execute();
        }
      }
      // Comme l'app : si le matelas remonte une erreur, on coupe la chauffe.
      int err = x[6];
      if (err != 0 && id(last_error) == 0 && st != 0) {
        ESP_LOGE("mat365", "Matelas en erreur (code %d) : arrêt de la chauffe", err);
        id(etat_securite).publish_state("Coupure : le matelas signale l'erreur " + to_string(err));
        id(mat_off).execute(2);
      }
      id(last_error) = err;
      id(matelas_en_erreur).publish_state(err != 0);
      return (float) err;

  - platform: template
    id: niveau_actuel_gauche
    name: "Niveau actuel gauche"
    icon: mdi:thermometer
    accuracy_decimals: 0
  - platform: template
    id: niveau_actuel_droite
    name: "Niveau actuel droite"
    icon: mdi:thermometer
    accuracy_decimals: 0
  # Octets 4 et 5 de l'état : durée par côté d'après l'app (sens à confirmer sur le vrai matelas).
  - platform: template
    id: duree_gauche
    name: "Durée remontée gauche"
    unit_of_measurement: h
    icon: mdi:timer-outline
    accuracy_decimals: 0
  - platform: template
    id: duree_droite
    name: "Durée remontée droite"
    unit_of_measurement: h
    icon: mdi:timer-outline
    accuracy_decimals: 0
  # Minuterie de sécurité de l'ESP (pas celle du matelas) : minutes avant coupure.
  - platform: template
    id: coupure_esp_gauche
    name: "Coupure de sécurité gauche dans"
    unit_of_measurement: min
    icon: mdi:timer-alert-outline
    accuracy_decimals: 0
  - platform: template
    id: coupure_esp_droite
    name: "Coupure de sécurité droite dans"
    unit_of_measurement: min
    icon: mdi:timer-alert-outline
    accuracy_decimals: 0
  # Octets bruts de la trame d'état (diagnostic, sens non confirmé)
  - platform: template
    id: octet_etat
    name: "Octet 2 brut (bits de chauffe)"
    entity_category: diagnostic
    accuracy_decimals: 0
  - platform: template
    id: octet_4
    name: "Octet 4 brut (sens non confirmé)"
    entity_category: diagnostic
    accuracy_decimals: 0
  - platform: template
    id: octet_5
    name: "Octet 5 brut (sens non confirmé)"
    entity_category: diagnostic
    accuracy_decimals: 0
  - platform: template
    id: octet_7
    name: "Octet 7 brut (contrôle supposé)"
    entity_category: diagnostic
    accuracy_decimals: 0
  # Mesures
  # Signal du matelas : annonces (même non connecté) ou RSSI du lien une fois connecté.
  - platform: template
    id: rssi_matelas
    name: "Signal Bluetooth du matelas"
    unit_of_measurement: dBm
    device_class: signal_strength
    state_class: measurement
    entity_category: diagnostic
    accuracy_decimals: 0
  # Repère antenne : un autre appareil fort (> -70 dBm) et le matelas faible = émetteur du matelas en cause.
  - platform: template
    id: rssi_voisin
    name: "Meilleur autre appareil Bluetooth"
    unit_of_measurement: dBm
    device_class: signal_strength
    state_class: measurement
    entity_category: diagnostic
    accuracy_decimals: 0
  - platform: template
    id: annonces_matelas
    name: "Annonces du matelas par minute"
    state_class: measurement
    entity_category: diagnostic
    accuracy_decimals: 0
  - platform: ble_client
    type: rssi
    id: rssi_lien
    ble_client_id: matelas
    internal: true
    update_interval: 30s
  - platform: wifi_signal
    name: "Signal Wi-Fi"
    entity_category: diagnostic
    update_interval: 60s
  - platform: uptime
    name: "Uptime"
    entity_category: diagnostic
    update_interval: 60s

text_sensor:
  - platform: template
    id: adresse_matelas
    name: "Adresse du matelas"
    icon: mdi:bluetooth
  - platform: template
    id: etat_detection
    name: "Détection du matelas"
    icon: mdi:bluetooth-settings
  - platform: template
    id: type_matelas
    name: "Type de nappe"
    entity_category: diagnostic
  - platform: template
    id: trame_brute
    name: "Dernière trame"
    entity_category: diagnostic
  - platform: template
    id: lien_ble
    name: "Lien Bluetooth du matelas"
    icon: mdi:bluetooth-connect
  - platform: template
    id: resultat_test_ble
    name: "Résultat du test Bluetooth seul"
    icon: mdi:bluetooth-settings
    entity_category: diagnostic
  - platform: template
    id: erreur_ble
    name: "Erreur Bluetooth"
    icon: mdi:bluetooth-off
    entity_category: diagnostic
  - platform: template
    id: etat_securite
    name: "Sécurité"
    icon: mdi:shield-check-outline
  - platform: debug
    reset_reason:
      name: "Cause du redémarrage"
      entity_category: diagnostic
  - platform: wifi_info
    ip_address:
      name: "Adresse IP"
      entity_category: diagnostic

binary_sensor:
  - platform: template
    id: matelas_connecte
    name: "Matelas connecté"
    device_class: connectivity
  - platform: template
    id: matelas_en_erreur
    name: "Matelas en erreur"
    device_class: problem

# ---------------------------------------------------------------------
# Commandes exposées à Home Assistant (premier essai : niveau 1, 1 h)
# ---------------------------------------------------------------------
number:
  - platform: template
    id: consigne_niveau_gauche
    name: "Niveau gauche"
    icon: mdi:thermostat
    min_value: 1
    max_value: 10
    step: 1
    initial_value: 1
    optimistic: true
    restore_value: true
    on_value:
      - if:
          condition:
            switch.is_on: chauffe_gauche
          then:
            - script.execute:
                id: mat_heat
                zone: 0
                level: !lambda "return (int) x;"
                hours: !lambda "return (int) id(consigne_duree_gauche).state;"
  - platform: template
    id: consigne_duree_gauche
    name: "Durée gauche (consigne)"
    icon: mdi:timer-cog-outline
    unit_of_measurement: h
    min_value: 1
    max_value: §{duree_max_h}
    step: 1
    initial_value: 1
    optimistic: true
    restore_value: true
  - platform: template
    id: consigne_niveau_droite
    name: "Niveau droite"
    icon: mdi:thermostat
    min_value: 1
    max_value: 10
    step: 1
    initial_value: 1
    optimistic: true
    restore_value: true
    on_value:
      - if:
          condition:
            switch.is_on: chauffe_droite
          then:
            - script.execute:
                id: mat_heat
                zone: 1
                level: !lambda "return (int) x;"
                hours: !lambda "return (int) id(consigne_duree_droite).state;"
  - platform: template
    id: consigne_duree_droite
    name: "Durée droite (consigne)"
    icon: mdi:timer-cog-outline
    unit_of_measurement: h
    min_value: 1
    max_value: §{duree_max_h}
    step: 1
    initial_value: 1
    optimistic: true
    restore_value: true

switch:
  # Gauche = zone unique sur une nappe 1 place.
  # restore_mode DISABLED : un redémarrage de l'ESP n'envoie rien au matelas (l'état vient des trames).
  - platform: template
    id: chauffe_gauche
    name: "Chauffe gauche"
    icon: mdi:heating-coil
    restore_mode: DISABLED
    turn_on_action:
      - script.execute:
          id: mat_heat
          zone: 0
          level: !lambda "return (int) id(consigne_niveau_gauche).state;"
          hours: !lambda "return (int) id(consigne_duree_gauche).state;"
    turn_off_action:
      - script.execute:
          id: mat_off
          zone: 0
  - platform: template
    id: chauffe_droite
    name: "Chauffe droite"
    icon: mdi:heating-coil
    restore_mode: DISABLED
    turn_on_action:
      - script.execute:
          id: mat_heat
          zone: 1
          level: !lambda "return (int) id(consigne_niveau_droite).state;"
          hours: !lambda "return (int) id(consigne_duree_droite).state;"
    turn_off_action:
      - script.execute:
          id: mat_off
          zone: 1
  # Coupe la connexion BLE (pour laisser un autre appareil, ex. un téléphone, se connecter). Rallumée d'office à chaque démarrage.
  - platform: ble_client
    ble_client_id: matelas
    id: connexion_ble
    name: "Connexion BLE"
    entity_category: config
    restore_mode: ALWAYS_ON

button:
  # Oublie l'adresse mémorisée et relance la détection (pas pendant une chauffe : l'ESP perdrait la main)
  - platform: template
    name: "Oublier le matelas"
    icon: mdi:link-off
    on_press:
      - lambda: |-
          if (id(mac_manuelle)) {
            ESP_LOGW("mat365", "Adresse fixée dans le YAML (mac_matelas) : changez-la dans DevForge");
            id(etat_detection).publish_state("Adresse saisie (manuelle) : à changer dans DevForge");
            return;
          }
          if (id(heat_since_l) != 0 || id(heat_since_r) != 0) {
            ESP_LOGW("mat365", "Chauffe en cours : éteignez avant d'oublier le matelas");
            id(etat_detection).publish_state("Éteignez la chauffe avant d'oublier le matelas");
            return;
          }
          id(mac_memorisee) = 0;
          id(mac_cible) = 0;
          id(ble_echecs) = 0;
          id(ble_reessai_ms) = 0;
          id(candidats).clear();
          id(premier_vu_ms) = 0;
          id(candidats_signales) = 0;
          id(matelas).disconnect();
          id(matelas).set_address(0);
          id(etat_detection).publish_state("Recherche d'un matelas « iBlanket »…");
          ESP_LOGI("mat365", "Matelas oublié : nouvelle recherche");
      - script.execute: mat_publier_adresse
      - script.execute: mat_sauver_flash
  # Diagnostic : coupe le Wi-Fi 60 s et tente la connexion au matelas sans partage de la radio.
  # Refusé pendant une chauffe. N'envoie aucune trame au matelas. Wi-Fi rallumé à la fin quoi qu'il arrive.
  - platform: template
    name: "Test Bluetooth seul (Wi-Fi coupé 60 s)"
    icon: mdi:bluetooth-audio
    entity_category: diagnostic
    on_press:
      - script.execute: mat_test_ble_seul
  - platform: template
    name: "Assainissement (5 h)"
    icon: mdi:bacteria-outline
    on_press:
      - script.execute: mat_sanitize
  - platform: template
    name: "Tout éteindre"
    icon: mdi:power
    on_press:
      - script.execute:
          id: mat_off
          zone: 2
`;

/** Réglages de sécurité repris tels quels d'un YAML matelas existant lors d'une mise à jour du modèle. */
const KEPT_SUBSTITUTIONS = ["duree_max_h", "marge_minuterie_min", "coupure_sans_ha_min"];

/** YAML généré par le modèle « Matelas chauffant 365 (BLE) » ? */
export function isMatelas365Yaml(yaml: string): boolean {
  return /Matelas chauffant 365 \(BLE\)/.test(String(yaml)) && /^\s+-\s*matelas365\.h\s*$/m.test(String(yaml));
}

/**
 * Régénère un YAML matelas avec la dernière version du modèle, en gardant nom, nom ESPHome, puce,
 * adresse du matelas, mode Wi-Fi et réglages de sécurité. null si ce n'est pas un YAML matelas.
 * Identique à l'entrée (au texte près) quand le modèle n'a pas changé.
 */
export function refreshMatelas365Yaml(yaml: string): string | null {
  const src = String(yaml ?? "");
  if (!isMatelas365Yaml(src)) return null;
  const unq = (v?: string) => (v ?? "").trim().replace(/\s+#.*$/, "").replace(/^["']|["']$/g, "");
  const esphomeName = unq(src.match(/^esphome:\s*\n(?:[ ]+.*\n)*?[ ]+name:\s*(.+)$/m)?.[1]);
  const name = unq(src.match(/^esphome:\s*\n(?:[ ]+.*\n)*?[ ]+friendly_name:\s*(.+)$/m)?.[1]) || esphomeName;
  if (!esphomeName) return null;
  let next = generateMatelas365Yaml({
    name,
    esphomeName,
    chip: matelasChipOfYaml(src),
    mac: matelasMacOfYaml(src),
    wifiMode: /^\s+ssid:\s*!secret\s+wifi_ssid/m.test(src) ? "secret" : "portal",
  });
  for (const key of KEPT_SUBSTITUTIONS) {
    const old = src.match(new RegExp(`^(\\s+${key}:\\s*)"(\\d+)"`, "m"))?.[2];
    if (old != null) next = next.replace(new RegExp(`^(\\s+${key}:\\s*)"\\d+"`, "m"), `$1"${old}"`);
  }
  return next;
}
