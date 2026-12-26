#!/usr/bin/env python3
"""
Optional Garmin Connect fetcher — gewicht, rusthartslag, HRV, slaap en de
hartslag tijdens krachttraining.

WAAROM PYTHON EN NIET NODE
--------------------------
Garmin heeft in maart 2026 zijn authenticatie gewijzigd, waardoor vrijwel het
hele onofficiële ecosysteem brak. De JavaScript-bibliotheken zijn afgeleid van
`garth`, dat sindsdien niet meer onderhouden wordt. Alleen python-garminconnect
is hersteld, door de login te herbouwen bovenop curl_cffi (dat de officiële
Android-app nabootst op TLS-niveau).

WAT DIT BETEKENT
----------------
Dit script is het brooste onderdeel van de hele applicatie. Het kan zonder
aankondiging stoppen met werken als Garmin opnieuw iets wijzigt. Daarom staat
het bewust los: valt dit om, dan blijft alles eromheen gewoon werken en voer je
je gegevens handmatig of via een CSV-export in.

Er is geen officieel alternatief: Garmin's Health API vereist goedkeuring als
bedrijf en wijst persoonlijk gebruik af.

INSTALLEREN (op de Pi)
----------------------
    sudo apt install -y python3-pip python3-venv
    cd ~/Trainingcoach-app/trainingscoach-server/scripts
    python3 -m venv garmin-venv
    ./garmin-venv/bin/pip install garminconnect

GEBRUIK
-------
    ./garmin-venv/bin/python garmin-fetch.py --days 7

Bij de eerste keer vraagt hij om je Garmin-inloggegevens (en een MFA-code als
je die hebt ingesteld). Daarna worden alleen tokens bewaard in ~/.garminconnect,
niet je wachtwoord.

Het script stuurt de opgehaalde gegevens naar de lokale API van deze server;
het schrijft zelf niet in de database.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import date, timedelta

SERVER_URL = os.environ.get("TRAININGSCOACH_URL", "http://localhost:3001")
TOKEN_DIR = os.path.expanduser("~/.garminconnect")
ENV_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")

# De server zet deze sleutel klaar in zijn datamap zodra er een wachtwoord op de
# app zit. Zo werkt dit script door zonder dat het wachtwoord in een bestand staat.
SLEUTEL_FILE = os.path.join(os.path.dirname(ENV_FILE), "data", "app-sleutel")


def app_sleutel():
    """De sleutel voor scripts, of None als de app geen wachtwoord heeft."""
    uit_omgeving = os.environ.get("TRAININGSCOACH_SLEUTEL")
    if uit_omgeving:
        return uit_omgeving.strip()
    try:
        with open(SLEUTEL_FILE) as f:
            return f.read().strip() or None
    except OSError:
        return None


def load_env_file():
    """
    Reads GARMIN_* settings from the server's .env.

    Storing credentials there is the only way to run this unattended: garth's
    session saving is broken in the version that still works with Garmin's
    current login, so every run has to authenticate afresh.
    """
    if not os.path.isfile(ENV_FILE):
        return
    with open(ENV_FILE) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key.startswith("GARMIN_") and key not in os.environ:
                os.environ[key] = value.strip().strip('"').strip("'")


load_env_file()


def vraag_app(path, payload):
    """POST naar de app, zonder uitleg bij fouten: die is aan wie dit aanroept."""
    sleutel = app_sleutel()
    req = urllib.request.Request(
        f"{SERVER_URL}{path}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", **({"X-App-Sleutel": sleutel} if sleutel else {})},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read() or "{}")


# Pas aan zodra het script echt draait; een test of --dry-run meldt niets.
_meld_aan_app = False


def meld(gelukt, melding):
    """Laat de app weten hoe het afliep, zodat het in Instellingen staat."""
    if not _meld_aan_app:
        return
    try:
        vraag_app("/api/garmin/resultaat", {"gelukt": gelukt, "melding": melding})
    except Exception as err:
        print(f"  (kon het resultaat niet aan de app melden: {err})")


OP_VERZOEK = "--op-verzoek"


def moet_ophalen():
    """Vraagt de app of er iets op te halen valt. Is hij niet bereikbaar, dan niet."""
    try:
        return bool(vraag_app("/api/garmin/opdracht", {}).get("ophalen"))
    except urllib.error.HTTPError as err:
        print(f"De app weigerde de vraag (HTTP {err.code}).", file=sys.stderr)
    except Exception:
        pass  # de app start net opnieuw op; over een minuut weer een kans
    return False


# Vóór het laden van garminconnect: dit draait elke minuut, en die bibliotheek
# laden kost op een Pi seconden.
if __name__ == "__main__":
    if OP_VERZOEK in sys.argv and not moet_ophalen():
        sys.exit(0)
    _meld_aan_app = "--dry-run" not in sys.argv


def fail(message, hint=None):
    meld(False, message)
    print(f"FOUT: {message}", file=sys.stderr)
    if hint:
        print(f"      {hint}", file=sys.stderr)
    sys.exit(1)


try:
    from garminconnect import Garmin
except ImportError:
    fail(
        "de bibliotheek 'garminconnect' is niet geïnstalleerd.",
        "Installeer met: ./garmin-venv/bin/pip install garminconnect",
    )


def _tokens_look_valid():
    """
    Checks the token files actually contain something.

    Existence alone isn't enough: garth's own dump() runs without error but
    writes empty files in the version we're stuck with, which meant the save
    step reported success while the next run failed to authenticate.
    """
    if not os.path.isdir(TOKEN_DIR):
        return False
    files = [f for f in os.listdir(TOKEN_DIR) if f.endswith(".json")]
    if not files:
        return False
    return any(os.path.getsize(os.path.join(TOKEN_DIR, f)) > 10 for f in files)


def _serialise(obj):
    """Turns a token object into something json.dump can handle."""
    for attr in ("model_dump", "dict", "_asdict"):
        method = getattr(obj, attr, None)
        if callable(method):
            try:
                return method()
            except Exception:
                pass
    if hasattr(obj, "__dict__") and obj.__dict__:
        return {k: v for k, v in obj.__dict__.items() if not k.startswith("_")}
    if isinstance(obj, dict):
        return obj
    return None


def _write_tokens_manually(client):
    """
    Last resort: read the tokens off the client and write them ourselves.

    garth was deprecated in March 2026 and its dump() silently produces empty
    files, so relying on the library to persist its own session no longer
    works. The tokens are still in memory after a successful login — this digs
    them out and writes the two files garth expects to read back.
    """
    # `client` first covers older layouts that put the tokens on the Garmin
    # object itself; `client.client` is where garminconnect 0.3.8 keeps them.
    holders = [client]
    for attr in ("client", "garth", "garth_client"):
        nested = getattr(client, attr, None)
        if nested is not None:
            holders.append(nested)
            inner = getattr(nested, "client", None)
            if inner is not None and inner is not nested:
                holders.append(inner)

    written = 0
    for holder in holders:
        for name, filename in (("oauth1_token", "oauth1_token.json"),
                               ("oauth2_token", "oauth2_token.json")):
            token = getattr(holder, name, None)
            if token is None:
                continue
            data = _serialise(token)
            if not data:
                continue
            try:
                os.makedirs(TOKEN_DIR, exist_ok=True)
                with open(os.path.join(TOKEN_DIR, filename), "w") as f:
                    json.dump(data, f, default=str)
                written += 1
            except Exception:
                continue
        if written:
            break

    return written > 0


def save_tokens(client):
    """
    Persists the session so the next run doesn't hit Garmin's login at all —
    which matters twice over: repeated logins trigger Garmin's rate limiting,
    and a cron job has no terminal to log in from.
    """
    candidates = [
        # garminconnect 0.3.8 keeps its garth session on `.client`, not `.garth`.
        # Every other entry below assumed `.garth` and so failed with
        # AttributeError, while garth.save() wrote empty files because the
        # module-level singleton is not the instance that logged in. This one
        # is the path that actually holds the tokens — keep it first.
        ("client.client.dump", lambda: client.client.dump(TOKEN_DIR)),
        ("client.garth.dump", lambda: client.garth.dump(TOKEN_DIR)),
        ("client.dump", lambda: client.dump(TOKEN_DIR)),
        ("client.garth_client.dump", lambda: client.garth_client.dump(TOKEN_DIR)),
        ("client.garth.client.dump", lambda: client.garth.client.dump(TOKEN_DIR)),
        ("garth.save", lambda: __import__("garth").save(TOKEN_DIR)),
        ("client.garth.save", lambda: client.garth.save(TOKEN_DIR)),
        ("handmatig wegschrijven", lambda: _write_tokens_manually(client)),
    ]

    problems = []
    for name, attempt in candidates:
        # Clear anything a previous attempt left behind, so an empty file from
        # one method can't be mistaken for a success by the next check.
        if os.path.isdir(TOKEN_DIR):
            for f in os.listdir(TOKEN_DIR):
                if f.endswith(".json"):
                    try:
                        os.remove(os.path.join(TOKEN_DIR, f))
                    except OSError:
                        pass

        try:
            attempt()
        except (AttributeError, ImportError) as err:
            problems.append(f"{name}: {type(err).__name__}")
            continue
        except Exception as err:
            problems.append(f"{name}: {err}")
            continue

        if _tokens_look_valid():
            print(f"Tokens opgeslagen in {TOKEN_DIR} via {name} (je wachtwoord wordt niet bewaard).")
            return True
        problems.append(f"{name}: bestanden bleven leeg")

    print()
    print("WAARSCHUWING: de sessie kon niet bruikbaar worden opgeslagen.")
    print("  Gevolg: de automatische taak kan niet inloggen en elke run vraagt")
    print("  opnieuw om je wachtwoord — wat het risico op blokkades vergroot.")
    print("  Geprobeerd:")
    for p in problems:
        print(f"    - {p}")
    print()
    print("  De garth-bibliotheek is sinds maart 2026 niet meer onderhouden; dit is")
    print("  daar een gevolg van. Je kunt het script gewoon handmatig blijven draaien.")
    print()
    return False


def is_rate_limited(err):
    text = str(err).lower()
    return "429" in text or "rate limit" in text or "too many requests" in text


def login(alleen_bewaard=False):
    """
    Logs in, reusing cached tokens when possible so we don't hammer Garmin's login.

    Met alleen_bewaard nooit een nieuwe login: op verzoek draait dit vaker op een
    dag, en juist herhaald inloggen lokt de blokkade van Garmin uit.
    """
    if not _tokens_look_valid():
        print("Geen bruikbare opgeslagen sessie gevonden; nieuwe login nodig.")
    else:
        try:
            client = Garmin()
            client.login(TOKEN_DIR)
            print("Ingelogd met opgeslagen tokens (geen nieuwe login nodig).")
            return client
        except Exception as err:
            # Worth reporting: a fresh login is the step that can hit Garmin's
            # rate limiting, so knowing it's coming explains a later failure.
            print(f"Opgeslagen sessie werkte niet ({type(err).__name__}); nieuwe login nodig.")

    if alleen_bewaard:
        fail("de bewaarde Garmin-sessie werkt niet meer. Draai het script op de server een keer met de "
             "hand, dan logt het opnieuw in: npm run garmin -- --days 1")

    email = os.environ.get("GARMIN_EMAIL")
    password = os.environ.get("GARMIN_PASSWORD")

    # Without a terminal (cron) and without stored credentials there's no way
    # in — say so plainly rather than raising EOFError on an input() prompt.
    if not sys.stdin.isatty() and not (email and password):
        fail(
            "geen Garmin-inloggegevens gevonden en er is geen terminal om ze te vragen.",
            "Zet GARMIN_EMAIL en GARMIN_PASSWORD in trainingscoach-server/.env,\n"
            "        of draai dit script handmatig vanuit een terminal.",
        )

    if not email:
        email = input("Garmin e-mailadres: ")
    if not password:
        import getpass
        password = getpass.getpass("Garmin wachtwoord: ")

    try:
        try:
            client = Garmin(email=email, password=password, return_on_mfa=True)
            result = client.login()
        except TypeError:
            # Older releases don't accept return_on_mfa
            client = Garmin(email, password)
            result = client.login()

        # Newer library versions signal MFA by returning a tuple
        if isinstance(result, tuple) and result and result[0] == "needs_mfa":
            if not sys.stdin.isatty():
                fail(
                    "Garmin vraagt om een MFA-code, en die kan een automatische taak niet invullen.",
                    "Automatisch ophalen werkt niet met tweestapsverificatie aan. Draai het script\n"
                    "        handmatig, of schakel MFA uit voor dit account als je dat acceptabel vindt.",
                )
            code = input("MFA-code uit je authenticator-app: ")
            client.resume_login(result[1], code)

        print("Ingelogd bij Garmin.")
        save_tokens(client)  # a failure here is a nuisance, not fatal
        return client

    except Exception as err:
        if is_rate_limited(err):
            fail(
                "Garmin heeft je IP-adres tijdelijk geblokkeerd (429).",
                "Dit is hun botbeveiliging, niet iets in deze code. Wacht een uur en probeer opnieuw.\n"
                "      Probeer NIET herhaaldelijk in te loggen - dat verlengt de blokkade.\n"
                "      Intussen kun je je gegevens gewoon handmatig invoeren bij Herstel in de app.",
            )
        fail(
            f"inloggen bij Garmin mislukt: {err}",
            "Als dit plotseling begon te falen, heeft Garmin waarschijnlijk zijn login gewijzigd.\n"
            "      Probeer: ./scripts/garmin-venv/bin/pip install --upgrade garminconnect\n"
            "      Werkt dat niet, voer je gegevens dan handmatig in via de app.",
        )


# Some failures are the same account-level problem repeated for every single
# day. Reporting them once, at the end, keeps the output readable.
_reported_problems = set()


def safe(fn, label):
    """Garmin's endpoints fail independently; one missing metric shouldn't abort the run."""
    try:
        return fn()
    except Exception as err:
        message = str(err)
        if "display name" in message.lower():
            _reported_problems.add(
                "display_name:Garmin meldt dat je profiel geen weergavenaam heeft, en het "
                "automatisch bepalen daarvan is niet gelukt.\n"
                "      Rusthartslag, Body Battery en stress blijven daardoor leeg; slaap, HRV en "
                "gewicht komen wel binnen.\n"
                "      Nieuwere Garmin-accounts hebben dit veld niet meer als instelling, dus dit "
                "is niet iets wat je zelf kunt aanzetten."
            )
        else:
            key = f"{label}:{message[:60]}"
            if key not in _reported_problems:
                _reported_problems.add(key)
                print(f"  (kon {label} niet ophalen: {err})")
        return None


def report_problems():
    """Prints account-level problems once, after the per-day output."""
    grouped = [p.split(":", 1)[1] for p in _reported_problems if p.startswith("display_name:")]
    if grouped:
        print()
        print("LET OP: " + grouped[0])


def ensure_display_name(client):
    """
    Newer Garmin accounts have no editable display name — Garmin replaced it
    with an opaque profile ID that the user can't change (the old field is now
    "Full Name"). The library still expects the old model and errors out on
    endpoints that need it.

    Fetching the profile ourselves and assigning it works around that: the
    value exists server-side, it just isn't exposed as a setting any more.
    """
    for attr in ("display_name", "displayName"):
        if getattr(client, attr, None):
            return True

    try:
        profile = client.get_user_profile()
    except Exception as err:
        print(f"  (kon profiel niet ophalen: {err})")
        return False

    name = None
    if isinstance(profile, dict):
        for key in ("displayName", "profileId", "userName", "id"):
            if profile.get(key):
                name = str(profile[key])
                break

    if not name:
        return False

    for attr in ("display_name", "displayName"):
        try:
            setattr(client, attr, name)
        except Exception:
            pass
    # Some calls read it off the nested garth client instead
    nested = getattr(client, "garth", None)
    if nested is not None:
        for attr in ("profile", "display_name"):
            try:
                if getattr(nested, attr, None) in (None, ""):
                    setattr(nested, attr, name)
            except Exception:
                pass

    print(f"Weergavenaam automatisch bepaald ({name[:8]}…) — dagstatistieken zijn nu beschikbaar.")
    return True


PLAUSIBELE_NACHTHARTSLAG = (25, 120)
MINIMAAL_AANTAL_METINGEN = 20


def hartslagwaarden(reeks):
    """
    Haalt bpm-waarden uit een hartslagreeks, in welke vorm Garmin hem ook geeft.

    De slaapreeks komt soms als [{"startGMT": ..., "value": 48}, ...] en soms
    als [[tijdstempel, 48], ...]. Welke van de twee hangt af van de versie van
    de bibliotheek, dus beide worden gelezen. Waarden buiten het menselijke
    bereik (en de None's die Garmin tussen de metingen zet wanneer de sensor
    even niets zag) vallen af.
    """
    laag, hoog = PLAUSIBELE_NACHTHARTSLAG
    waarden = []
    for sample in reeks or []:
        if isinstance(sample, dict):
            bpm = sample.get("value")
        elif isinstance(sample, (list, tuple)) and len(sample) >= 2:
            bpm = sample[1]
        else:
            bpm = sample
        if isinstance(bpm, (int, float)) and laag <= bpm <= hoog:
            waarden.append(bpm)
    return waarden


def overnight_heart_rate(sleep):
    """
    De gemiddelde hartslag tijdens de nacht zelf.

    Dit is iets anders dan Garmin's restingHeartRate, en dat verschil is de
    reden dat deze functie bestaat. Die laatste is een DAGwaarde: de laagste
    aanhoudende hartslag over het hele etmaal. Lees je hem 's ochtends af, dan
    gaat hij over je nacht; lig je 's middags een uur op de bank met een lagere
    hartslag, dan is het 's avonds dat getal geworden. Hetzelfde veld, dezelfde
    dag, een ander antwoord — en dus een basislijn die beweegt om redenen die
    niets met herstel te maken hebben.

    De nachthartslag ligt vast zodra je wakker bent. Hij wordt uit de
    slaapreeks berekend, over het slaapvenster en niets anders.

    Het gemiddelde, niet het laagste punt: een minimum is een extreme waarde en
    springt van nacht tot nacht, terwijl het gemiddelde over een paar honderd
    metingen een rustige lijn geeft. Een gemiddelde ligt wel structureel hoger
    dan Garmin's getal — dat is geen fout, het meet iets anders, en daarom
    staan ze in de app naast elkaar in plaats van door elkaar.

    Geeft None als er te weinig metingen zijn; een halve nacht is geen nacht.
    """
    if not isinstance(sleep, dict):
        return None
    for sleutel in ("sleepHeartRate", "heartRateValues", "sleepHeartRateValues"):
        waarden = hartslagwaarden(sleep.get(sleutel))
        if len(waarden) >= MINIMAAL_AANTAL_METINGEN:
            return round(sum(waarden) / len(waarden))
    return None


def slaapvenster(sleep):
    """Begin en eind van de nacht in milliseconden, als Garmin ze meegeeft."""
    daily = (sleep or {}).get("dailySleepDTO") or {}
    start = daily.get("sleepStartTimestampGMT")
    eind = daily.get("sleepEndTimestampGMT")
    if isinstance(start, (int, float)) and isinstance(eind, (int, float)) and eind > start:
        return start, eind
    return None


def overnight_uit_dagreeks(dagreeks, venster):
    """
    Terugval: de nachthartslag uit de hartslagreeks van de hele dag.

    Nodig omdat niet elke versie van de bibliotheek de slaapreeks meelevert.
    Werkt alleen met een slaapvenster erbij — zonder dat is het de dagwaarde
    waar we juist vanaf wilden.
    """
    if not venster or not isinstance(dagreeks, dict):
        return None
    start, eind = venster
    binnen = [
        s for s in dagreeks.get("heartRateValues") or []
        if isinstance(s, (list, tuple)) and len(s) >= 2
        and isinstance(s[0], (int, float)) and start <= s[0] <= eind
    ]
    waarden = hartslagwaarden(binnen)
    if len(waarden) < MINIMAAL_AANTAL_METINGEN:
        return None
    return round(sum(waarden) / len(waarden))


def collect(client, day):
    """
    Gathers one day of wellness data.

    Which endpoint holds what was determined empirically (see
    scripts/garmin-fields.py) rather than from documentation, because Garmin
    moves fields around and several endpoints return 403 on personal accounts:

      get_stats / get_user_summary / get_rhr_day  -> 403, unusable
      get_sleep_data   -> sleep duration, restingHeartRate AND the night's
                          heart-rate series
      get_stress_data  -> avgStressLevel
      get_body_battery -> readings in bodyBatteryValuesArray
      get_hrv_data     -> HRV when the device records it

    Returns None when nothing usable came back.
    """
    iso = day.isoformat()
    entry = {"date": iso, "source": "garmin"}

    # Sleep is the workhorse here: it carries resting heart rate too, which is
    # the field the (403-blocked) stats endpoint was supposed to provide.
    sleep = safe(lambda: client.get_sleep_data(iso), "slaapgegevens")
    if sleep:
        daily = sleep.get("dailySleepDTO") or {}

        seconds = daily.get("sleepTimeSeconds")
        if seconds:
            entry["sleepMinutes"] = round(seconds / 60)

        # Resting HR sits at the top level of the sleep response, not inside
        # dailySleepDTO where you'd expect it. Let op: dit is Garmin's
        # DAGwaarde en hij verandert nog gedurende de dag — zie
        # overnight_heart_rate() voor waarom dat niet de maat is die je wil.
        if sleep.get("restingHeartRate") is not None:
            entry["restingHr"] = sleep["restingHeartRate"]

        # Slaapfasen. Zeven uur met twee uur diepe slaap is iets anders dan
        # zeven uur die vooral licht waren, dus die gaan apart mee in plaats
        # van op te tellen tot één getal.
        for bron, doel in (
            ("deepSleepSeconds", "deepSleepMin"),
            ("remSleepSeconds", "remSleepMin"),
            ("lightSleepSeconds", "lightSleepMin"),
            ("awakeSleepSeconds", "awakeMin"),
        ):
            seconden = daily.get(bron)
            if isinstance(seconden, (int, float)) and seconden >= 0:
                entry[doel] = round(seconden / 60)

        # Ademhaling in rust: loopt als eerste op bij vermoeidheid en bij een
        # opkomende infectie, vaak nog voordat de hartslag reageert.
        adem = daily.get("averageRespirationValue")
        if isinstance(adem, (int, float)) and 4 <= adem <= 40:
            entry["respirationAvg"] = round(adem, 1)

        # Garmin rekent de gemiddelde hartslag over het slaapvenster zelf al
        # uit. Dat is dezelfde grootheid als overnight_heart_rate() maakt, maar
        # dan volgens hun eigen definitie van het venster — dus die gaat voor,
        # en onze berekening blijft de terugval voor apparaten die hem niet
        # meeleveren.
        nacht = daily.get("avgHeartRate")
        if not isinstance(nacht, (int, float)) or not (25 <= nacht <= 120):
            nacht = None
        if nacht is None:
            nacht = overnight_heart_rate(sleep)
        if nacht is None:
            # Geen slaapreeks in dit antwoord; dan de dagreeks, maar alleen het
            # stuk dat binnen de nacht valt.
            dagreeks = safe(lambda: client.get_heart_rates(iso), "hartslagreeks")
            nacht = overnight_uit_dagreeks(dagreeks, slaapvenster(sleep))
        if nacht is not None:
            entry["sleepingHr"] = round(nacht)

        scores = daily.get("sleepScores") or {}
        overall = scores.get("overall") or {}
        if overall.get("value") is not None:
            entry["sleepScore"] = overall["value"]

    if entry.get("respirationAvg") is None:
        adem_dag = safe(lambda: client.get_respiration_data(iso), "ademhaling")
        waarde = (adem_dag or {}).get("avgSleepRespirationValue")
        if isinstance(waarde, (int, float)) and 4 <= waarde <= 40:
            entry["respirationAvg"] = round(waarde, 1)

    hrv = safe(lambda: client.get_hrv_data(iso), "HRV")
    if hrv:
        summary = hrv.get("hrvSummary") or {}
        for key in ("lastNightAvg", "lastNight5MinHigh", "weeklyAvg"):
            if summary.get(key) is not None:
                entry["hrvMs"] = summary[key]
                break

    stress = safe(lambda: client.get_stress_data(iso), "stressgegevens")
    if stress and stress.get("avgStressLevel") is not None:
        # Garmin reports -1 when it has no measurement for the day.
        if stress["avgStressLevel"] >= 0:
            entry["stressAvg"] = stress["avgStressLevel"]

    battery = safe(lambda: client.get_body_battery(iso), "Body Battery")
    if battery:
        # Returned as a list of day-objects, each holding an array of
        # [timestamp, status, level, ...] readings.
        readings = []
        for block in battery if isinstance(battery, list) else [battery]:
            for sample in (block or {}).get("bodyBatteryValuesArray") or []:
                if isinstance(sample, (list, tuple)):
                    for value in sample[1:]:
                        if isinstance(value, (int, float)) and 0 <= value <= 100:
                            readings.append(value)
                            break
        if readings:
            entry["bodyBatteryMax"] = max(readings)
            entry["bodyBatteryMin"] = min(readings)

    has_data = any(entry.get(k) is not None for k in
                   ["restingHr", "sleepingHr", "hrvMs", "sleepMinutes", "sleepScore",
                    "bodyBatteryMax", "stressAvg", "deepSleepMin", "remSleepMin",
                    "respirationAvg"])
    return entry if has_data else None


def dagreeks_metingen(dagreeks):
    """[[tijdstip in ms, bpm], ...] uit de hartslag van een hele dag, zonder de gaten."""
    if not isinstance(dagreeks, dict):
        return []
    return [
        [s[0], s[1]] for s in dagreeks.get("heartRateValues") or []
        if isinstance(s, (list, tuple)) and len(s) >= 2
        and isinstance(s[0], (int, float)) and isinstance(s[1], (int, float)) and s[1] > 0
    ]


def activiteit_metingen(details):
    """
    [[tijdstip in ms, bpm], ...] uit de details van een activiteit.

    Garmin geeft een tabel zonder vaste kolommen: metricDescriptors zegt op welke
    plek de tijd en de hartslag staan, en dat verschilt per soort activiteit.
    """
    if not isinstance(details, dict):
        return []
    plek = {d.get("key"): d.get("metricsIndex") for d in details.get("metricDescriptors") or []}
    tijd, hart = plek.get("directTimestamp"), plek.get("directHeartRate")
    if tijd is None or hart is None:
        return []
    uit = []
    for rij in details.get("activityDetailMetrics") or []:
        m = rij.get("metrics") or []
        if len(m) > max(tijd, hart) and m[tijd] and m[hart]:
            uit.append([m[tijd], m[hart]])
    return sorted(uit)


def collect_kracht(client, start, end):
    """De krachtactiviteiten die je in Garmin aanzette, met hun hartslag."""
    activiteiten = safe(lambda: client.get_activities_by_date(start.isoformat(), end.isoformat()), "activiteiten")
    out = []
    for act in activiteiten or []:
        if (act.get("activityType") or {}).get("typeKey") != "strength_training":
            continue
        nummer, lokaal = act.get("activityId"), act.get("startTimeLocal") or ""
        metingen = activiteit_metingen(safe(lambda: client.get_activity_details(nummer), "hartslag van een activiteit"))
        if len(metingen) < 2 or len(lokaal) < 13:
            print(f"  (krachtactiviteit van {lokaal or 'onbekende datum'} heeft geen bruikbare hartslag)")
            continue
        uur, begin = int(lokaal[11:13]), metingen[0][0]
        out.append({
            "id": f"garmin-act-{nummer}",
            "date": lokaal[:10],
            "timeOfDay": "ochtend" if uur < 12 else "middag" if uur < 18 else "avond",
            "startedAt": begin,
            "metingen": [[round((t - begin) / 1000), bpm] for t, bpm in metingen],
        })
    return out


def collect_weight(client, start, end):
    """Body composition from an Index scale, if present."""
    data = safe(lambda: client.get_body_composition(start.isoformat(), end.isoformat()), "gewicht")
    if not data:
        return []
    out = []
    for item in data.get("dateWeightList", []):
        # Garmin reports weight in grams
        grams = item.get("weight")
        if not grams:
            continue
        entry = {
            "id": f"garmin-{item.get('samplePk') or item.get('date')}",
            "date": (item.get("calendarDate") or "")[:10],
            "weight_kg": round(grams / 1000, 1),
        }
        if item.get("bodyFat") is not None:
            entry["body_fat_pct"] = round(item["bodyFat"], 1)
        if entry["date"]:
            out.append(entry)
    return out


def post(path, payload):
    try:
        return vraag_app(path, payload)
    except urllib.error.HTTPError as err:
        # The server answered, so "can't reach the server" would be misleading.
        # Show what it actually said — that's what points at the real problem.
        try:
            detail = json.loads(err.read() or "{}")
            detail = detail.get("details") or detail.get("error") or ""
        except Exception:
            detail = ""
        if err.code == 401:
            fail(f"de app zit op slot en de sleutel ontbreekt of klopt niet (HTTP 401 op {path}).",
                 f"De sleutel hoort in {SLEUTEL_FILE} te staan. Staat hij ergens anders,\n"
                 "        zet hem dan in de omgevingsvariabele TRAININGSCOACH_SLEUTEL.")
        fail(f"de server wees {path} af (HTTP {err.code}){': ' + detail if detail else ''}.",
             "De server draait dus wel. Controleer of hij de laatste versie draait:\n"
             "        cd ~/Trainingcoach-app && git pull && pm2 restart trainingscoach")
    except Exception as err:
        fail(f"kon de server niet bereiken op {SERVER_URL}{path}: {err}",
             "Draait de Trainingscoach-server? Controleer met: pm2 status")


def main():
    parser = argparse.ArgumentParser(description="Haalt Garmin-welzijnsgegevens op en stuurt ze naar Trainingscoach.")
    parser.add_argument("--days", type=int, default=7, help="aantal dagen terug (standaard 7)")
    parser.add_argument("--dry-run", action="store_true", help="alleen tonen, niets versturen")
    parser.add_argument(OP_VERZOEK, action="store_true",
                        help="alleen ophalen als de app erom vraagt (voor cron, elke minuut)")
    args = parser.parse_args()

    client = login(alleen_bewaard=args.op_verzoek)

    # Do this before fetching: without it every day-stats call fails with
    # "Display name is not set", and that's not something the user can fix in
    # Garmin's settings any more.
    ensure_display_name(client)

    end = date.today()
    start = end - timedelta(days=args.days - 1)

    print(f"\nOphalen van {start} t/m {end}...")
    entries = []
    hartslag = []
    for offset in range(args.days):
        day = start + timedelta(days=offset)
        print(f"  {day}")
        entry = collect(client, day)
        if entry:
            entries.append(entry)
        hartslag += dagreeks_metingen(safe(lambda: client.get_heart_rates(day.isoformat()), "hartslag van de dag"))

    weights = collect_weight(client, start, end)
    kracht = collect_kracht(client, start, end)

    report_problems()
    print(f"\nGevonden: {len(entries)} dagen welzijnsdata, {len(weights)} gewichtsmetingen, {len(hartslag)} hartslagmetingen, "
          f"{len(kracht)} krachtactiviteiten")

    if args.dry_run:
        print(json.dumps({"wellness": entries, "weights": weights}, indent=2))
        return

    if entries:
        result = post("/api/wellness/bulk", {"entries": entries})
        print(f"Welzijnsdata verstuurd: {result}")

    # Eerst de activiteiten: die zijn preciezer, en waar er een is slaat de app
    # de hartslag van de hele dag over.
    for opname in kracht:
        try:
            post("/api/workout-logs/hartslag", opname)
        except SystemExit:
            print(f"  (krachtactiviteit van {opname['date']} overgeslagen)")

    # De app zoekt er zelf de krachttrainingen bij waarvan de klok liep.
    if hartslag:
        result = post("/api/workout-logs/hartslag-dag", {"metingen": hartslag})
        print(f"Hartslag gevonden bij {result.get('trainingen', 0)} krachttraining(en).")

    sent = 0
    for w in weights:
        try:
            post("/api/weight-logs", w)
            sent += 1
        except SystemExit:
            # post() already explained the problem; keep going so one bad
            # measurement doesn't discard the rest.
            print(f"  (gewichtsmeting van {w['date']} overgeslagen)")
    if weights:
        print(f"{sent} van {len(weights)} gewichtsmetingen verstuurd.")

    meld(True, f"Herstelgegevens van {len(entries)} dag(en), krachtactiviteiten: {len(kracht)}.")
    print("\nKlaar. Klik in de app op 'Ververs gegevens' om ze te zien.")


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        meld(False, f"het script liep vast: {err}")
        raise
