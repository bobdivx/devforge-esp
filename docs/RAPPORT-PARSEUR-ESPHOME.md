# Rapport du parseur ESPHome (web/lib/esphome-model.ts)

Catalogue : 785 appareils (data/esphome-catalog.json du 2026-10-11), dont 659 avec YAML.

- YAML parsés sans erreur : **642 / 659 (97.4 %)**, soit 81.8 % des 785 appareils (126 n'ont pas de YAML dans le catalogue).
- Plateforme reconnue (esp32, esp8266, bk72xx…) : 615 (95.8 % des YAML parsés).
- Composants reconnus : **9123** (14.2 par appareil).
- Broches lues : 6191, dont 6183 résolues en GPIO ou extenseur (99.9 %).
- Durée : 1497 ms.

## Composants par domaine

- binary_sensor : 2527
- switch : 2159
- sensor : 1696
- output : 850
- light : 575
- component : 358
- text_sensor : 268
- number : 138
- time : 138
- button : 137
- select : 66
- display : 58
- remote_receiver : 33
- remote_transmitter : 25
- fan : 22
- touchscreen : 15
- datetime : 12
- climate : 11
- cover : 11
- speaker : 9
- microphone : 7
- media_player : 3
- lock : 2
- audio_dac : 2
- event : 1

## YAML en échec (YAML source mal formé dans le catalogue)

- Arlec-Grid-Connect-Smart-Ceiling-Fan-DCF4002 : Implicit keys need to be on a single line
- DIY-Smart_Switch : Nested mappings are not allowed in compact mappings
- ESP32-Deep-Sleep-BME280 : Unresolved alias (the anchor must be set before the alias): redacted*.co.uk
- Etekcity-Voltson-ESW01-EU : Nested mappings are not allowed in compact mappings
- Etekcity-Voltson-ESW01-USA-R6P : Implicit map keys need to be followed by map values
- Feit-BPA800-RGBW-AG-2 : All mapping items must start at the same column
- Feit-BPA800-RGBW-AG-2-P : All mapping items must start at the same column
- Feit-PLUG3-WIFI-WP-2 : Implicit keys need to be on a single line
- Generic-Remote-Receiver : Le YAML n'est pas un dictionnaire de configuration.
- Hama-Wifi-LED-Lamp-RGBW-10W-806lm : Implicit keys need to be on a single line
- LCTech-ESP32-Relay-X16 : All mapping items must start at the same column
- Norvi-IIOT-AE02-I : Nested mappings are not allowed in compact mappings
- Shelly-3EM : Implicit keys need to be on a single line
- Shelly-EM : A block sequence may not be used as an implicit map key
- Sonoff-RF-Bridge : Nested mappings are not allowed in compact mappings
- Tuya-Smart-Socket-USB : A block sequence may not be used as an implicit map key
- wyze-bulb-color-v2 : Implicit keys need to be on a single line
