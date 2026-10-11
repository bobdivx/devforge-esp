"""HLK-LD2451 (radar 24 GHz véhicules) pour ESPHome — composant externe DevForgeESP.

Protocole HLK « LD2451 Serial communication protocol » V1.03, UART 115200 bauds 8N1 :
trame F4 F3 F2 F1 | longueur (2 o, petit-boutiste) | nb cibles | alarme | N × 5 octets
(angle-0x80, distance m, sens, vitesse km/h, SNR) | F8 F7 F6 F5.

Au démarrage (et à chaque retour des données après une coupure du radar), le composant envoie
le profil de détection (commandes FD FC FB FA … 04 03 02 01, ACK vérifiés, sans bloquer la boucle).
Les défauts visent la détection de personnes : portée 100 m, deux sens, vitesse min 0 km/h.

Utilisation :
  external_components:
    - source:
        type: local
        path: /app/esphome-components   # dans l'image Docker DevForgeESP (ou ./components après export zip)
      components: [ld2451]
  ld2451:
    id: radar
    uart_id: uart_radar
    max_distance: 100      # m (10-255)
    direction: both        # both | approaching | away
    min_speed: 0           # km/h (0-120)
    no_target_delay: 5s    # maintien après disparition de la cible (0-255 s) : radar ET présence
    throttle: 500ms        # publication des cibles au plus toutes les 500 ms, seulement au changement

Réglages en direct depuis Home Assistant (sans recompiler) : des entités template appellent
id(radar).set_max_distance(x), set_direction(), set_min_speed(), set_no_target_delay(),
set_enabled() puis id(radar).update_profile() ; apply_profile() renvoie le profil tout de suite.
"""
import esphome.codegen as cg
from esphome.components import uart
import esphome.config_validation as cv
from esphome.const import CONF_ID, CONF_DIRECTION

DEPENDENCIES = ["uart"]
CODEOWNERS = ["@bobdivx"]
MULTI_CONF = True

CONF_LD2451_ID = "ld2451_id"
CONF_PRESENCE_PROFILE = "presence_profile"
CONF_MAX_DISTANCE = "max_distance"
CONF_MIN_SPEED = "min_speed"
CONF_NO_TARGET_DELAY = "no_target_delay"
CONF_TRIGGER_COUNT = "trigger_count"
CONF_SNR_THRESHOLD = "snr_threshold"
CONF_THROTTLE = "throttle"

DIRECTIONS = {"away": 0, "approaching": 1, "both": 2}

ld2451_ns = cg.esphome_ns.namespace("ld2451")
LD2451Component = ld2451_ns.class_("LD2451Component", cg.Component, uart.UARTDevice)


def _meters(value):
    """« 100 », « 100m » ou « 100 m » → mètres entiers (10-255)."""
    if isinstance(value, str):
        value = value.strip().lower().removesuffix("m").strip()
    return cv.int_range(min=10, max=255)(cv.positive_int(value))


def _kmh(value):
    if isinstance(value, str):
        value = value.strip().lower().replace("km/h", "").strip()
    return cv.int_range(min=0, max=120)(cv.positive_int(value))


def _snr(value):
    value = cv.int_range(min=0, max=8)(value)
    if value in (1, 2):
        raise cv.Invalid("snr_threshold : 0 (défaut du radar, 4) ou 3 à 8")
    return value


CONFIG_SCHEMA = (
    cv.Schema(
        {
            cv.GenerateID(): cv.declare_id(LD2451Component),
            # Envoie le profil ci-dessous au radar (démarrage + reconnexion). false = config du radar inchangée.
            cv.Optional(CONF_PRESENCE_PROFILE, default=True): cv.boolean,
            cv.Optional(CONF_MAX_DISTANCE, default=100): _meters,
            cv.Optional(CONF_DIRECTION, default="both"): cv.enum(DIRECTIONS, lower=True),
            cv.Optional(CONF_MIN_SPEED, default=0): _kmh,
            cv.Optional(CONF_NO_TARGET_DELAY, default="5s"): cv.All(
                cv.positive_time_period_seconds, cv.Range(max=cv.TimePeriod(seconds=255))
            ),
            cv.Optional(CONF_THROTTLE, default="500ms"): cv.All(
                cv.positive_time_period_milliseconds, cv.Range(min=cv.TimePeriod(milliseconds=100), max=cv.TimePeriod(seconds=60))
            ),
            # Sensibilité (commande 0x0003), envoyée seulement si l'une des deux clés est présente.
            cv.Optional(CONF_TRIGGER_COUNT): cv.int_range(min=1, max=10),
            cv.Optional(CONF_SNR_THRESHOLD): _snr,
        }
    )
    .extend(uart.UART_DEVICE_SCHEMA)
    .extend(cv.COMPONENT_SCHEMA)
)

FINAL_VALIDATE_SCHEMA = uart.final_validate_device_schema(
    "ld2451", require_rx=True, require_tx=True, parity="NONE", stop_bits=1
)


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    await uart.register_uart_device(var, config)
    cg.add(var.set_presence_profile(config[CONF_PRESENCE_PROFILE]))
    cg.add(var.set_max_distance(config[CONF_MAX_DISTANCE]))
    cg.add(var.set_direction(config[CONF_DIRECTION]))
    cg.add(var.set_min_speed(config[CONF_MIN_SPEED]))
    cg.add(var.set_no_target_delay(config[CONF_NO_TARGET_DELAY].total_seconds))
    cg.add(var.set_throttle(config[CONF_THROTTLE].total_milliseconds))
    if CONF_TRIGGER_COUNT in config or CONF_SNR_THRESHOLD in config:
        cg.add(var.set_sensitivity(config.get(CONF_TRIGGER_COUNT, 1), config.get(CONF_SNR_THRESHOLD, 0)))
