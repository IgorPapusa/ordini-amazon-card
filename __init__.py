"""Integrazione Ordini Amazon: registro ordini salvato in un file JSON.

File dati:
- /config/ordini_amazon/ordini.json          (ordini)
- /config/ordini_amazon/impostazioni.json    (giorni di avviso di default)

API (richiedono autenticazione):
- GET  /api/ordini_amazon/lista                 -> {"ordini": [...], "aggiornato": "..."}
- POST /api/ordini_amazon/salva     {ordine}    -> aggiunge o modifica (chiave: nr)
- POST /api/ordini_amazon/elimina   {nr}        -> rimuove un ordine
- GET  /api/ordini_amazon/impostazioni          -> {"giorni_recensione": 6, "giorni_rimborso_lavorativi": 7}
- POST /api/ordini_amazon/impostazioni {...}    -> salva le impostazioni

Migrazione una tantum: se il file ordini.json non esiste, importa gli eventi di
calendar.ordini_amazon (prima crea un backup del calendario).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import date, datetime
from pathlib import Path

from aiohttp import web

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import HomeAssistantView, StaticPathConfig
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import HomeAssistant

_LOGGER = logging.getLogger(__name__)

DOMAIN = "ordini_amazon"
CALENDAR = "calendar.ordini_amazon"
DATA_DIR = "ordini_amazon"
FILE_NAME = "ordini.json"
SETTINGS_FILE = "impostazioni.json"
LOCK_KEY = f"{DOMAIN}_lock"

DEFAULT_IMPOSTAZIONI = {
    "giorni_recensione": 6,
    "giorni_rimborso_lavorativi": 7,
}


def _paths(hass: HomeAssistant) -> tuple[Path, Path]:
    base = Path(hass.config.path(DATA_DIR))
    return base, base / FILE_NAME


def _settings_path(hass: HomeAssistant) -> Path:
    return Path(hass.config.path(DATA_DIR)) / SETTINGS_FILE


def _read(path: Path) -> dict:
    if not path.exists():
        return {"ordini": [], "aggiornato": None}
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def _read_settings(path: Path) -> dict:
    """Legge le impostazioni, con i default per i valori mancanti."""
    out = dict(DEFAULT_IMPOSTAZIONI)
    if path.exists():
        try:
            with path.open(encoding="utf-8") as f:
                saved = json.load(f)
            for k in DEFAULT_IMPOSTAZIONI:
                if isinstance(saved, dict) and k in saved:
                    out[k] = saved[k]
        except ValueError:
            _LOGGER.warning("impostazioni.json non leggibile, uso i default")
    return out


def _write(path: Path, data: dict) -> None:
    """Scrittura atomica: file temporaneo e poi sostituzione."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def _parse_desc(desc: str) -> dict | None:
    try:
        d = json.loads(desc or "")
    except ValueError:
        return None
    if not isinstance(d, dict) or d.get("t") != "ord":
        return None
    d.pop("t", None)
    return d


async def _migra(hass: HomeAssistant, base: Path, path: Path) -> None:
    """Una sola volta: copia il calendario in un file e lo salva in ordini.json."""
    if path.exists():
        _LOGGER.info("ordini.json già presente, migrazione non necessaria")
        return
    if hass.states.get(CALENDAR) is None:
        _LOGGER.warning("Migrazione ordini: %s non disponibile, riprovo dopo l'avvio", CALENDAR)
        return

    oggi = date.today()
    try:
        resp = await hass.services.async_call(
            "calendar", "get_events",
            {
                "entity_id": CALENDAR,
                "start_date_time": "2015-01-01T00:00:00",
                "end_date_time": "2040-12-31T00:00:00",
            },
            blocking=True,
            return_response=True,
        )
        events = (resp or {}).get(CALENDAR, {}).get("events", [])
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("Migrazione ordini saltata, calendario non letto: %s", err)
        return

    backup = base / f"ordini_amazon_backup_{oggi.isoformat()}.json"
    _write(backup, {"calendario": CALENDAR, "eventi": events})

    ordini = []
    for e in events:
        d = _parse_desc(e.get("description") or "")
        if not d:
            continue
        if not d.get("data"):
            d["data"] = str(e.get("start") or "")[:10]
        ordini.append(d)
    ordini.sort(key=lambda x: x.get("nr") or 0)

    _write(path, {"ordini": ordini, "aggiornato": datetime.now().isoformat(timespec="seconds")})
    _LOGGER.info("Migrazione ordini completata: %d ordini, backup in %s", len(ordini), backup.name)


def _valida_impostazioni(body: dict) -> dict:
    """Accetta solo i due campi noti, interi tra 1 e 90. Solleva ValueError se non validi."""
    out = {}
    for k in DEFAULT_IMPOSTAZIONI:
        if k not in body:
            continue
        v = body[k]
        if isinstance(v, bool) or not isinstance(v, int) or not 1 <= v <= 90:
            raise ValueError(f"{k} deve essere un numero intero tra 1 e 90")
        out[k] = v
    return out


class OrdiniListaView(HomeAssistantView):
    url = "/api/ordini_amazon/lista"
    name = "api:ordini_amazon:lista"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        _, path = _paths(hass)
        data = await hass.async_add_executor_job(_read, path)
        return self.json(data)


class OrdiniSalvaView(HomeAssistantView):
    url = "/api/ordini_amazon/salva"
    name = "api:ordini_amazon:salva"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        try:
            ordine = await request.json()
        except ValueError:
            return self.json_message("JSON non valido", status_code=400)
        if not isinstance(ordine, dict) or not ordine.get("nr"):
            return self.json_message("campo nr obbligatorio", status_code=400)

        _, path = _paths(hass)
        async with hass.data.setdefault(LOCK_KEY, asyncio.Lock()):
            data = await hass.async_add_executor_job(_read, path)
            lista = [o for o in data.get("ordini", []) if o.get("nr") != ordine["nr"]]
            lista.append(ordine)
            lista.sort(key=lambda x: x.get("nr") or 0)
            data = {"ordini": lista, "aggiornato": datetime.now().isoformat(timespec="seconds")}
            await hass.async_add_executor_job(_write, path, data)
        return self.json({"ok": True, "nr": ordine["nr"]})


class OrdiniEliminaView(HomeAssistantView):
    url = "/api/ordini_amazon/elimina"
    name = "api:ordini_amazon:elimina"
    requires_auth = True

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        try:
            body = await request.json()
            nr = body["nr"]
        except (ValueError, KeyError, TypeError):
            return self.json_message("campo nr obbligatorio", status_code=400)

        _, path = _paths(hass)
        async with hass.data.setdefault(LOCK_KEY, asyncio.Lock()):
            data = await hass.async_add_executor_job(_read, path)
            lista = [o for o in data.get("ordini", []) if o.get("nr") != nr]
            data = {"ordini": lista, "aggiornato": datetime.now().isoformat(timespec="seconds")}
            await hass.async_add_executor_job(_write, path, data)
        return self.json({"ok": True, "nr": nr})


class ImpostazioniView(HomeAssistantView):
    url = "/api/ordini_amazon/impostazioni"
    name = "api:ordini_amazon:impostazioni"
    requires_auth = True

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        data = await hass.async_add_executor_job(_read_settings, _settings_path(hass))
        return self.json(data)

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError("body non valido")
            nuove = _valida_impostazioni(body)
        except ValueError as err:
            return self.json_message(str(err), status_code=400)

        path = _settings_path(hass)
        async with hass.data.setdefault(LOCK_KEY, asyncio.Lock()):
            attuali = await hass.async_add_executor_job(_read_settings, path)
            attuali.update(nuove)
            await hass.async_add_executor_job(_write, path, attuali)
        return self.json(attuali)


CARD_URL = "/ordini_amazon_card"
CARD_FILE = "ordini-card.js"


def _versione_integrazione(directory: Path) -> str:
    with (directory / "manifest.json").open(encoding="utf-8") as f:
        return str(json.load(f).get("version", "0"))


async def _registra_card(hass: HomeAssistant) -> None:
    """Serve la card dall'integrazione e la carica nel frontend: nessuna risorsa da gestire a mano."""
    directory = Path(__file__).parent
    card = directory / "www" / CARD_FILE
    if not card.exists():
        _LOGGER.warning("Card %s non trovata, la card non sarà caricata", card)
        return
    versione = await hass.async_add_executor_job(_versione_integrazione, directory)
    await hass.http.async_register_static_paths(
        [StaticPathConfig(f"{CARD_URL}/{CARD_FILE}", str(card), False)]
    )
    add_extra_js_url(hass, f"{CARD_URL}/{CARD_FILE}?v={versione}")


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    base, path = _paths(hass)
    await hass.async_add_executor_job(base.mkdir, 0o755, True, True)
    await _registra_card(hass)
    hass.http.register_view(OrdiniListaView())
    hass.http.register_view(OrdiniSalvaView())
    hass.http.register_view(OrdiniEliminaView())
    hass.http.register_view(ImpostazioniView())

    async def _migra_dopo_avvio(_event=None) -> None:
        await _migra(hass, base, path)

    if hass.is_running:
        await _migra_dopo_avvio()
    else:
        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, _migra_dopo_avvio)

    _LOGGER.info("Integrazione ordini_amazon caricata")
    return True