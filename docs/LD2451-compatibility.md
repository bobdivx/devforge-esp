# Compatibilité LD2451 avec ESPHome

## Analyse firmware actuel

Le firmware `firmware/dfesp/LD2451.cpp` parse le protocole **LD2450** :
- **Header** : `0xAA 0xFF 0x03 0x00`
- **Footer** : `0x55 0xCC`
- **Baud** : 256000

Ce protocole correspond exactement au composant ESPHome `ld2450` officiel.

## Conclusion

Le capteur HLK-LD2451 dans notre firmware utilise en réalité le **même protocole que le LD2450**.
Aucun external_component nécessaire : utiliser `ld2450` dans ESPHome.

## Configuration ESPHome recommandée

\`\`\`yaml
uart:
  - id: ld2450_uart
    tx_pin: GPIO17
    rx_pin: GPIO16
    baud_rate: 256000

ld2450:
  uart_id: ld2450_uart
  throttle: 1000ms

sensor:
  - platform: ld2450
    target_count:
      name: "Présences"
\`\`\`
