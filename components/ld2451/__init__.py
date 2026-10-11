"""HLK-LD2451 (radar 24 GHz véhicules) pour ESPHome — composant externe DevForgeESP.

Reprend le décodage du firmware maison (firmware/dfesp/dfesp.ino, parseLd2451) :
trame F4 F3 F2 F1 | longueur (2 o) | cibles de 13 octets | F8 F7 F6 F5, UART 115200 bauds (vérifié).

Utilisation :
  external_components:
    - source:
        type: local
        path: /app/esphome-components   # dans l'image Docker DevForgeESP (ou ./components après export zip)
      components: [ld2451]
  ld2451:
    id: radar
    uart_id: uart_radar
"""
import esphome.codegen as cg
from esphome.components import uart
import esphome.config_validation as cv
from esphome.const import CONF_ID

DEPENDENCIES = ["uart"]
CODEOWNERS = ["@bobdivx"]
MULTI_CONF = True

CONF_LD2451_ID = "ld2451_id"
CONF_PRESENCE_PROFILE = "presence_profile"

ld2451_ns = cg.esphome_ns.namespace("ld2451")
LD2451Component = ld2451_ns.class_("LD2451Component", cg.Component, uart.UARTDevice)

CONFIG_SCHEMA = (
    cv.Schema(
        {
            cv.GenerateID(): cv.declare_id(LD2451Component),
            # Profil « présence » du firmware maison : portée 10 m, deux sens, vitesse min 0.
            cv.Optional(CONF_PRESENCE_PROFILE, default=True): cv.boolean,
        }
    )
    .extend(uart.UART_DEVICE_SCHEMA)
    .extend(cv.COMPONENT_SCHEMA)
)

FINAL_VALIDATE_SCHEMA = uart.final_validate_device_schema(
    "ld2451", require_rx=True, parity="NONE", stop_bits=1
)


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    await uart.register_uart_device(var, config)
    cg.add(var.set_presence_profile(config[CONF_PRESENCE_PROFILE]))
