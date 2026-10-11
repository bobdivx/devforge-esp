#!/usr/bin/env python3
"""Génère data/esphome-components.json depuis le code officiel d'ESPHome.

Source : le paquet Python `esphome` (dépôt https://github.com/esphome/esphome,
répertoire esphome/components/*/), introspecté à l'import : DEPENDENCIES, CONFIG_SCHEMA
des composants et de leurs plateformes (sensor.py, binary_sensor.py, switch/__init__.py…).
Le code Python d'ESPHome est sous licence MIT (le C++ sous GPLv3) ; on n'en extrait que des
métadonnées (noms, bus, clés de configuration). Documentation : https://esphome.io (CC BY-NC-SA 4.0),
seuls des liens y pointent.

Usage : python3 scripts/build-esphome-components.py [sortie.json]
"""
import importlib
import json
import os
import re
import sys
from datetime import datetime, timezone

import esphome
import esphome.components as components_pkg
import esphome.config_validation as cv
import esphome.pins as pins_mod
from esphome.const import __version__ as ESPHOME_VERSION

BUSES = ["uart", "i2c", "spi", "one_wire", "i2s_audio", "modbus", "canbus", "remote_receiver", "remote_transmitter"]
BUS_ID_KEYS = {"uart_id": "uart", "i2c_id": "i2c", "spi_id": "spi", "one_wire_id": "one_wire", "i2s_audio_id": "i2s_audio", "modbus_id": "modbus"}
ENTITY_DOMAINS = [
    "sensor", "binary_sensor", "switch", "light", "output", "fan", "cover", "climate", "number", "select", "button",
    "text_sensor", "text", "lock", "valve", "display", "media_player", "alarm_control_panel", "event", "datetime",
    "time", "touchscreen", "speaker", "microphone", "update", "stepper", "water_heater", "one_wire", "audio_dac",
]
CORE = {"esphome", "esp32", "esp8266", "rp2040", "bk72xx", "rtl87xx", "ln882x", "libretiny", "host", "nrf52", "zephyr"}
PIN_KEY = re.compile(r"^(pin|pins|.*_pin|pin_[a-z0-9]+|sda|scl|clk|mosi|miso|data|clock|latch|sclk|cs|dc|busy|reset)$")
SKIP_KEYS = {"id", "name", "internal", "disabled_by_default", "icon", "entity_category", "device_class", "unit_of_measurement",
             "accuracy_decimals", "state_class", "filters", "web_server", "mqtt_id", "setup_priority", "force_update",
             "expire_after", "device_id", "restore_mode", "inverted", "platform"}

PIN_VALIDATORS = {id(v) for v in vars(pins_mod).values() if callable(v)}
COMMON_KEYS = set()


def collect_common_keys():
    """Clés communes à toutes les entités (nom, MQTT, web_server…) : exclues des paramètres."""
    for base in (getattr(cv, n, None) for n in dir(cv) if n.endswith("_SCHEMA")):
        try:
            COMMON_KEYS.update(str(k) for k in schema_dict(base))
        except Exception:  # noqa: BLE001
            pass
    for domain in ENTITY_DOMAINS:
        try:
            mod = importlib.import_module(f"esphome.components.{domain}")
        except Exception:  # noqa: BLE001
            continue
        for attr in dir(mod):
            if attr.endswith("_SCHEMA"):
                try:
                    COMMON_KEYS.update(str(k) for k in schema_dict(getattr(mod, attr)))
                except Exception:  # noqa: BLE001
                    pass
        for fn in ("sensor_schema", "binary_sensor_schema", "switch_schema", "button_schema", "number_schema", "select_schema", "text_sensor_schema", "light_schema"):
            if hasattr(mod, fn):
                try:
                    COMMON_KEYS.update(str(k) for k in schema_dict(getattr(mod, fn)()))
                except Exception:  # noqa: BLE001
                    pass
    COMMON_KEYS.difference_update({"pin", "update_interval", "address"})


def schema_dict(schema, depth=0):
    """Dictionnaire {clé voluptuous: validateur} d'un schéma ESPHome (Schema, All, extend…)."""
    if depth > 6 or schema is None:
        return {}
    if isinstance(schema, dict):
        return schema
    inner = getattr(schema, "schema", None)
    if isinstance(inner, dict):
        return inner
    validators = getattr(schema, "validators", None)
    if validators:
        out = {}
        for v in validators:
            out.update(schema_dict(v, depth + 1))
        return out
    return {}


def is_pin(key, validator):
    if id(validator) in PIN_VALIDATORS:
        return True
    text = repr(validator)
    if "pin_schema" in text or "gpio" in text.lower() and "pin" in text.lower():
        return True
    return bool(PIN_KEY.match(key)) and not isinstance(validator, (dict,)) and "use_id" not in text


def default_of(marker):
    try:
        d = getattr(marker, "default", None)
    except Exception:  # noqa: BLE001
        return None
    if d is None:
        return None
    try:
        value = d() if callable(d) else d
    except Exception:  # noqa: BLE001
        return None
    if isinstance(value, bool) or isinstance(value, (int, float)):
        return value
    if isinstance(value, str):
        return value if value not in ("...", "None") else None
    text = str(value)
    return text if len(text) < 40 and text not in ("...", "None") else None


def describe(schema):
    try:
        keys = schema_dict(schema)
    except Exception:  # noqa: BLE001
        keys = {}
    params, pin_keys, buses, subs = [], [], set(), []
    for marker, validator in keys.items():
        key = str(marker)
        if key in BUS_ID_KEYS:
            buses.add(BUS_ID_KEYS[key])
            continue
        if key in SKIP_KEYS or key in COMMON_KEYS or key.startswith("on_") or key.endswith("_id"):
            continue
        required = type(marker).__name__ == "Required"
        if is_pin(key, validator):
            pin_keys.append({"key": key, "required": required})
            continue
        try:
            nested = schema_dict(validator)
        except Exception:  # noqa: BLE001
            nested = {}
        if nested and any(str(k) in ("name", "id") for k in nested):
            subs.append(key)  # sous-entité (temperature:, humidity:, target_1:…)
            continue
        entry = {"key": key, "required": required}
        d = default_of(marker)
        if key == "address" and isinstance(d, int):
            d = f"0x{d:02x}"
        if d is not None:
            entry["default"] = d
        params.append(entry)
    return params[:16], pin_keys, sorted(buses), subs[:24]


def deps(module):
    out = []
    for name in ("DEPENDENCIES", "AUTO_LOAD"):
        value = getattr(module, name, [])
        if callable(value):
            try:
                value = value()
            except Exception:  # noqa: BLE001
                value = []
        out += [v for v in value if isinstance(v, str)]
    return out


DOC_PAGES = set()


def load_doc_pages():
    """Pages réelles de la doc (dépôt esphome/esphome-docs) pour des liens qui ne cassent pas."""
    import urllib.request

    url = "https://api.github.com/repos/esphome/esphome-docs/git/trees/current?recursive=1"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "devforge-esp", "Accept": "application/vnd.github+json"})
        token = os.environ.get("GITHUB_TOKEN")
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(req, timeout=30) as resp:
            tree = json.load(resp).get("tree", [])
    except Exception as err:  # noqa: BLE001
        print(f"Doc ESPHome indisponible ({err}) : liens non vérifiés.", file=sys.stderr)
        return
    prefix = "src/content/docs/components/"
    for item in tree:
        path = item.get("path", "")
        if path.startswith(prefix) and path.endswith((".mdx", ".md")):
            page = path[len(prefix):].rsplit(".", 1)[0]
            DOC_PAGES.add(page[: -len("/index")] if page.endswith("/index") else page)


def doc_url(name, domain=None, domains=()):
    stripped = re.sub(r"_(i2c|spi|uart|base|ble|cs5460a)$", "", name)
    candidates = []
    for d in ([domain] if domain else list(domains)):
        candidates += [f"{d}/{name}", f"{d}/{stripped}"]
    candidates += [name, stripped]
    if domain:
        candidates += [f"{dd}/{name}" for dd in domains]
    for c in candidates:
        if c in DOC_PAGES:
            return f"https://esphome.io/components/{c}/"
    if DOC_PAGES:
        return None
    return f"https://esphome.io/components/{domain}/{name}/" if domain else f"https://esphome.io/components/{name}/"


def main(out_path):
    collect_common_keys()
    load_doc_pages()
    base = os.path.dirname(components_pkg.__file__)
    names = sorted(d for d in os.listdir(base) if os.path.isfile(os.path.join(base, d, "__init__.py")))
    result, failures = [], []
    for name in names:
        if name in CORE:
            continue
        try:
            module = importlib.import_module(f"esphome.components.{name}")
        except Exception as err:  # noqa: BLE001
            failures.append(f"{name}: {err!r}"[:120])
            continue
        comp_deps = deps(module)
        entry = {
            "name": name,
            "kind": "domain" if name in ENTITY_DOMAINS else "component",
            "domains": [],
            "platforms": {},
            "bus": [b for b in BUSES if b in comp_deps and b != name],
            "pinKeys": [],
            "params": [],
            "multiConf": bool(getattr(module, "MULTI_CONF", False)),
            "codeowners": list(getattr(module, "CODEOWNERS", []))[:4],
            "doc": doc_url(name),
        }
        schema = getattr(module, "CONFIG_SCHEMA", None)
        if schema is not None and name not in ENTITY_DOMAINS:
            params, pin_keys, buses, subs = describe(schema)
            entry["params"], entry["pinKeys"] = params, pin_keys
            entry["bus"] = sorted(set(entry["bus"]) | set(buses))
            if subs:
                entry["subEntities"] = subs
        for domain in ENTITY_DOMAINS:
            path_file = os.path.join(base, name, f"{domain}.py")
            path_dir = os.path.join(base, name, domain, "__init__.py")
            if domain == name or not (os.path.isfile(path_file) or os.path.isfile(path_dir)):
                continue
            try:
                pm = importlib.import_module(f"esphome.components.{name}.{domain}")
            except Exception as err:  # noqa: BLE001
                failures.append(f"{name}.{domain}: {err!r}"[:120])
                continue
            pdeps = deps(pm)
            params, pin_keys, buses, subs = describe(getattr(pm, "CONFIG_SCHEMA", None))
            platform = {
                "bus": sorted({b for b in BUSES if b in pdeps} | set(buses) | set(entry["bus"])),
                "pinKeys": pin_keys,
                "params": params,
                "doc": doc_url(name, domain),
            }
            if subs:
                platform["subEntities"] = subs
            try:
                pkeys = {str(k) for k in schema_dict(getattr(pm, "CONFIG_SCHEMA", None))}
            except Exception:  # noqa: BLE001
                pkeys = set()
            if name in pdeps or f"{name}_id" in pkeys:
                platform["hub"] = name
            entry["platforms"][domain] = platform
            entry["domains"].append(domain)
        entry["doc"] = doc_url(name, None, entry["domains"])
        for domain, platform in entry["platforms"].items():
            platform["doc"] = doc_url(name, domain, entry["domains"]) or entry["doc"]
        result.append(entry)

    data = {
        "source": "https://github.com/esphome/esphome (esphome/components/*)",
        "license": "Métadonnées extraites du code Python d'ESPHome (licence MIT). Documentation liée : esphome.io (CC BY-NC-SA 4.0).",
        "esphomeVersion": ESPHOME_VERSION,
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "count": len(result),
        "failures": failures,
        "components": result,
    }
    # Une ligne par composant : diff hebdomadaire lisible, fichier compact.
    items = ",\n".join("  " + json.dumps(c, ensure_ascii=False, separators=(",", ":")) for c in result)
    head = {k: v for k, v in data.items() if k != "components"}
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "components": [\n' + items + "\n ]\n}\n")
    print(f"{len(result)} composants ESPHome {ESPHOME_VERSION} → {out_path} ({len(failures)} échecs d'import)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "data", "esphome-components.json"))
