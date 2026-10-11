import esphome.codegen as cg
from esphome.components import sensor
import esphome.config_validation as cv
from esphome.const import (
    CONF_DISTANCE,
    CONF_SPEED,
    CONF_ANGLE,
    DEVICE_CLASS_DISTANCE,
    DEVICE_CLASS_SPEED,
    ENTITY_CATEGORY_DIAGNOSTIC,
    STATE_CLASS_MEASUREMENT,
    STATE_CLASS_TOTAL_INCREASING,
    UNIT_METER,
    UNIT_DEGREES,
    UNIT_KILOMETER_PER_HOUR,
)

from . import CONF_LD2451_ID, LD2451Component

DEPENDENCIES = ["ld2451"]
CONF_TARGET_COUNT = "target_count"
CONF_BYTES_RECEIVED = "bytes_received"
CONF_FRAMES_VALID = "frames_valid"
CONF_FRAMES_INVALID = "frames_invalid"
MAX_TARGETS = 5
CONF_X = "x"
CONF_Y = "y"

TARGET_SCHEMA = cv.Schema(
    {
        # Résolution du radar : 1 m, 1 km/h, 1°.
        cv.Optional(CONF_DISTANCE): sensor.sensor_schema(
            unit_of_measurement=UNIT_METER, accuracy_decimals=0, device_class=DEVICE_CLASS_DISTANCE, state_class=STATE_CLASS_MEASUREMENT
        ),
        cv.Optional(CONF_SPEED): sensor.sensor_schema(
            unit_of_measurement=UNIT_KILOMETER_PER_HOUR, accuracy_decimals=0, device_class=DEVICE_CLASS_SPEED, state_class=STATE_CLASS_MEASUREMENT
        ),
        # Angle négatif = cible à gauche du radar.
        cv.Optional(CONF_ANGLE): sensor.sensor_schema(
            unit_of_measurement=UNIT_DEGREES, accuracy_decimals=0, state_class=STATE_CLASS_MEASUREMENT, icon="mdi:angle-acute"
        ),
        # Position calculée (repère du radar : x vers la droite, y droit devant), 0,1 m.
        cv.Optional(CONF_X): sensor.sensor_schema(
            unit_of_measurement=UNIT_METER, accuracy_decimals=1, device_class=DEVICE_CLASS_DISTANCE, state_class=STATE_CLASS_MEASUREMENT, icon="mdi:axis-x-arrow"
        ),
        cv.Optional(CONF_Y): sensor.sensor_schema(
            unit_of_measurement=UNIT_METER, accuracy_decimals=1, device_class=DEVICE_CLASS_DISTANCE, state_class=STATE_CLASS_MEASUREMENT, icon="mdi:axis-y-arrow"
        ),
    }
)


def _counter(icon):
    return sensor.sensor_schema(
        accuracy_decimals=0, state_class=STATE_CLASS_TOTAL_INCREASING, entity_category=ENTITY_CATEGORY_DIAGNOSTIC, icon=icon
    )


CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(CONF_LD2451_ID): cv.use_id(LD2451Component),
        cv.Optional(CONF_TARGET_COUNT): sensor.sensor_schema(accuracy_decimals=0, state_class=STATE_CLASS_MEASUREMENT, icon="mdi:account-group"),
        **{cv.Optional(f"target_{i + 1}"): TARGET_SCHEMA for i in range(MAX_TARGETS)},
        # Diagnostic UART, publié toutes les 10 s.
        cv.Optional(CONF_BYTES_RECEIVED): _counter("mdi:swap-horizontal"),
        cv.Optional(CONF_FRAMES_VALID): _counter("mdi:check-circle-outline"),
        cv.Optional(CONF_FRAMES_INVALID): _counter("mdi:alert-circle-outline"),
    }
)


async def to_code(config):
    hub = await cg.get_variable(config[CONF_LD2451_ID])
    if CONF_TARGET_COUNT in config:
        cg.add(hub.set_target_count_sensor(await sensor.new_sensor(config[CONF_TARGET_COUNT])))
    for i in range(MAX_TARGETS):
        target = config.get(f"target_{i + 1}")
        if not target:
            continue
        if CONF_DISTANCE in target:
            cg.add(hub.set_distance_sensor(i, await sensor.new_sensor(target[CONF_DISTANCE])))
        if CONF_SPEED in target:
            cg.add(hub.set_speed_sensor(i, await sensor.new_sensor(target[CONF_SPEED])))
        if CONF_ANGLE in target:
            cg.add(hub.set_angle_sensor(i, await sensor.new_sensor(target[CONF_ANGLE])))
        if CONF_X in target:
            cg.add(hub.set_x_sensor(i, await sensor.new_sensor(target[CONF_X])))
        if CONF_Y in target:
            cg.add(hub.set_y_sensor(i, await sensor.new_sensor(target[CONF_Y])))
    if CONF_BYTES_RECEIVED in config:
        cg.add(hub.set_bytes_received_sensor(await sensor.new_sensor(config[CONF_BYTES_RECEIVED])))
    if CONF_FRAMES_VALID in config:
        cg.add(hub.set_frames_valid_sensor(await sensor.new_sensor(config[CONF_FRAMES_VALID])))
    if CONF_FRAMES_INVALID in config:
        cg.add(hub.set_frames_invalid_sensor(await sensor.new_sensor(config[CONF_FRAMES_INVALID])))
