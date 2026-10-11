import esphome.codegen as cg
from esphome.components import binary_sensor
import esphome.config_validation as cv
from esphome.const import DEVICE_CLASS_MOTION, DEVICE_CLASS_PRESENCE

from . import CONF_LD2451_ID, LD2451Component

DEPENDENCIES = ["ld2451"]
CONF_HAS_TARGET = "has_target"
CONF_APPROACHING = "has_approaching_target"

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(CONF_LD2451_ID): cv.use_id(LD2451Component),
        # Présence : au moins une cible, maintenue `no_target_delay` après la dernière.
        cv.Optional(CONF_HAS_TARGET): binary_sensor.binary_sensor_schema(device_class=DEVICE_CLASS_PRESENCE),
        # Une cible approche (octet d'alarme ou sens 00), même maintien.
        cv.Optional(CONF_APPROACHING): binary_sensor.binary_sensor_schema(device_class=DEVICE_CLASS_MOTION, icon="mdi:arrow-collapse-down"),
    }
)


async def to_code(config):
    hub = await cg.get_variable(config[CONF_LD2451_ID])
    if CONF_HAS_TARGET in config:
        cg.add(hub.set_has_target_binary_sensor(await binary_sensor.new_binary_sensor(config[CONF_HAS_TARGET])))
    if CONF_APPROACHING in config:
        cg.add(hub.set_approaching_binary_sensor(await binary_sensor.new_binary_sensor(config[CONF_APPROACHING])))
