import esphome.codegen as cg
from esphome.components import text_sensor
import esphome.config_validation as cv
from esphome.const import CONF_DIRECTION, ENTITY_CATEGORY_DIAGNOSTIC

from . import CONF_LD2451_ID, LD2451Component

DEPENDENCIES = ["ld2451"]
CONF_LAST_BYTES = "last_bytes"
CONF_RADAR_CONFIG = "radar_config"
MAX_TARGETS = 5

# Sens de chaque cible : « approche », « s'éloigne » ou « aucune ».
TARGET_SCHEMA = cv.Schema({cv.Optional(CONF_DIRECTION): text_sensor.text_sensor_schema(icon="mdi:arrow-left-right")})

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(CONF_LD2451_ID): cv.use_id(LD2451Component),
        # 16 derniers octets reçus en hexadécimal (toutes les 10 s).
        cv.Optional(CONF_LAST_BYTES): text_sensor.text_sensor_schema(entity_category=ENTITY_CATEGORY_DIAGNOSTIC, icon="mdi:hexadecimal"),
        # Résultat de l'envoi du profil (réglage relu dans le radar, ou cause d'échec).
        cv.Optional(CONF_RADAR_CONFIG): text_sensor.text_sensor_schema(entity_category=ENTITY_CATEGORY_DIAGNOSTIC, icon="mdi:tune"),
        **{cv.Optional(f"target_{i + 1}"): TARGET_SCHEMA for i in range(MAX_TARGETS)},
    }
)


async def to_code(config):
    hub = await cg.get_variable(config[CONF_LD2451_ID])
    if CONF_LAST_BYTES in config:
        cg.add(hub.set_last_bytes_text_sensor(await text_sensor.new_text_sensor(config[CONF_LAST_BYTES])))
    if CONF_RADAR_CONFIG in config:
        cg.add(hub.set_radar_config_text_sensor(await text_sensor.new_text_sensor(config[CONF_RADAR_CONFIG])))
    for i in range(MAX_TARGETS):
        target = config.get(f"target_{i + 1}") or {}
        if CONF_DIRECTION in target:
            cg.add(hub.set_direction_text_sensor(i, await text_sensor.new_text_sensor(target[CONF_DIRECTION])))
