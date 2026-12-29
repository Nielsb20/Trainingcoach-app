# Trainingscoach — self-hosted server (voorbereidend scaffold)

Dit is de backend-tegenhanger van de Trainingscoach-artifact: dezelfde rekenkern
(TSS/CTL/ATL, hartslag-/vermogenszones, snelheid, hoogtemeters, Normalized Power),
nu als een echte Node/Express-server met SQLite-database, klaar om op je NUC te
draaien. De AI-coach-aanroep gebeurt hier server-side, zodat je Anthropic API-sleutel
nooit in de browser terechtkomt.

## Wat hier al staat

- `src/lib/calculations.js` — de volledige, geteste rekenkern (zie `calculations.test.js`)
- `src/db/schema.sql` + `src/db/db.js` — SQLite-schema en verbinding
- `src/routes/*` — REST-endpoints voor schema/profiel, kracht- en cardiologs, gewicht,
  evenementen, coach, en import/export
- `src/routes/coach.js` — bouwt exact dezelfde payload als de artifact-versie en roept
  het taalmodel aan met je eigen sleutel (uit `.env`, nooit blootgesteld aan de client)
- `src/routes/analysis.js` — zoneverdeling per week en de vermogenscurve
- `src/routes/planned.js` — gepland vs. daadwerkelijk gedaan
- `src/lib/llmProvider.js` — providerlaag: ondersteunt **Google Gemini** én **Anthropic**,
  omschakelbaar via één instelling in `.env`
- `src/routes/strava.js` + `src/lib/strava.js` — volledige Strava-integratie: OAuth,
  automatische tokenvernieuwing, webhook-ontvangst en handmatige synchronisatie
- `scripts/strava-subscription.js` — hulpscript om het webhook-abonnement te beheren
- `src/routes/importExport.js` — importeert het exacte JSON-formaat van de
  "Exporteer alles (JSON)"-knop uit de artifact-versie, dus je kunt je huidige data
  1-op-1 overzetten

## De frontend

De React-UI staat in het aparte project `trainingscoach-frontend`. Die bouw je met
`npm run build`, wat rechtstreeks naar de `public/`-map hier schrijft — daarna
serveert deze server zowel de UI als de API op één poort. Zie de README daar.

## Wat hier nog NIET staat
- **Meerdere gebruikers.** Er is één optioneel wachtwoord (zie "Beveiliging" in de
  README van de repo), geen accounts.

## Installeren op de NUC

```bash
# 1. Node.js 18+ nodig (check met: node --version)
# 2. Op de meeste Linux-distributies moet je bouwgereedschap hebben voor better-sqlite3
#    (het compileert een kleine native module bij installatie):
sudo apt update && sudo apt install -y build-essential python3

# 3. Dependencies installeren
npm install

# 4. .env aanmaken en invullen
cp .env.example .env
# open .env en vul één API-sleutel in (GEMINI_API_KEY of ANTHROPIC_API_KEY)

# 5. Testen dat de rekenkern klopt (geen dependencies nodig, draait los)
npm test

# 6. Server starten
npm start
# -> Trainingscoach-server draait op http://localhost:3001
```

> **Alternatief zonder compilatie:** als je Node 22+ hebt, heeft Node zelf al ingebouwde
> SQLite-ondersteuning (`node:sqlite`, momenteel experimenteel). Getest tegen exact dit
> schema (inserts, foreign keys, cascade-delete — alles werkt) zonder `build-essential`
> nodig te hebben. De API is vrijwel identiek aan better-sqlite3 (`.prepare().run()/.all()/.get()`),
> dus `src/db/db.js` is met een paar regels aan te passen als je dat liever hebt:
> ```js
> const { DatabaseSync } = require("node:sqlite");
> const db = new DatabaseSync(DB_PATH);
> ```

Check daarna `http://localhost:3001/api/health` — die moet `{"ok":true}` teruggeven.

## Welk AI-model gebruikt de coach?

Instelbaar via `.env`, zonder code aan te passen:

| | Google Gemini | Anthropic |
|---|---|---|
| Kosten | Gratis tier (1.500 verzoeken/dag), geen creditcard | Betalen per gebruik |
| Sleutel ophalen | https://aistudio.google.com | https://console.anthropic.com |
| Instellen | `GEMINI_API_KEY=...` | `ANTHROPIC_API_KEY=...` |

Laat `LLM_PROVIDER` leeg en de server kiest automatisch: staat er een
`GEMINI_API_KEY`, dan wordt Gemini gebruikt. Wil je expliciet vastzetten (bijv.
omdat beide sleutels ingevuld staan), zet dan `LLM_PROVIDER=anthropic` of
`LLM_PROVIDER=gemini`.

Bij Gemini wordt het JSON-antwoordformaat afgedwongen via `responseSchema`, wat
betrouwbaarder is dan het alleen in de prompt vragen. Bij Anthropic gebeurt dat
via de systeemprompt, met een terugvaloptie als er toch geen geldig JSON terugkomt.

Controleren wat er actief is:

```bash
curl http://localhost:3001/api/coach/provider
# -> {"configured":true,"provider":"gemini","model":"gemini-2.5-flash"}
```

## Je bestaande data overzetten

1. In de huidige artifact-versie: Schema-tab → "Exporteer alles (JSON)".
2. Met de server draaiend:
   ```bash
   curl -X POST http://localhost:3001/api/import \
     -H "Content-Type: application/json" \
     --data @trainingscoach-backup-2026-XX-XX.json
   ```
3. Check `http://localhost:3001/api/cardio-logs` om te zien of je sessies er staan.

## 24/7 laten draaien

Met Docker, zodat de server na een crash of reboot vanzelf weer opstart:

```bash
cd trainingscoach-server
docker compose up -d --build
```

Eén deploy vervangt server én interface. Dat is bewust zo: de interface wordt
**in het image** gebouwd en niet op de host. Stond hij in een volume, dan
verving een deploy alleen de server en bleef het scherm staan tot iemand met
de hand `npm run build` draaide — en dat vergeten levert een interface op die
niet bij de server past, wat je pas merkt als een knop iets anders doet dan
hij belooft.

Gevolg voor de bouwcontext: die is de **repowortel**, niet `trainingscoach-server`.
Het image heeft beide mappen nodig. Dat staat in `compose.yaml` en in
`.dockerignore` in de wortel; draai je `docker build` met de hand, dan hoort
dat er ook zo uit te zien:

```bash
docker build -f trainingscoach-server/Dockerfile -t trainingscoach .
```

Alleen je eigen gegevens zitten in een volume: `data/` met de database en
`.env` met je sleutels. Die overleven een deploy, de rest wordt vervangen.

Zonder Docker kan het ook met een process manager:

```bash
npm install -g pm2
pm2 start src/server.js --name trainingscoach
pm2 save
pm2 startup   # volg de instructies die dit commando toont
```

In dat geval bouw je de interface wél zelf, met `npm run build` in
`trainingscoach-frontend`.

## Volgende stappen

1. Strava-webhook publiek bereikbaar maken (zie hieronder) als je automatische import wilt

## Strava koppelen

De koppeling bestaat uit twee losse delen, met verschillende eisen:

| | Wat het doet | Publiek bereikbaar nodig? |
|---|---|---|
| **OAuth** | Jouw server mag data ophalen | Nee — de omleiding loopt via jouw browser |
| **Webhook** | Strava seint jouw server in bij een nieuwe rit | Ja — Strava's servers bellen jouw server |

Je kunt dus prima met deel 1 beginnen en deel 2 later doen. Zonder webhook werkt
alles ook, alleen druk je zelf op "Nu synchroniseren" in plaats van dat het
vanzelf binnenkomt.

### Deel 1 — OAuth (werkt binnen je LAN)

1. Registreer een API-app op https://www.strava.com/settings/api
   - **Authorization Callback Domain**: het IP of de hostnaam van je Pi, bijv. `192.168.1.121`
     (alleen het domein/IP, zonder `http://` en zonder pad)
2. Zet de gegevens in `.env`:
   ```
   STRAVA_CLIENT_ID=12345
   STRAVA_CLIENT_SECRET=...
   STRAVA_WEBHOOK_VERIFY_TOKEN=verzin-hier-iets-willekeurigs
   ```
3. Herstart de server (`docker compose up -d` in `trainingscoach-server`, of `pm2 restart trainingscoach`)
4. Ga in de app naar **Cardio loggen → Strava** en klik op "Verbinden met Strava"
5. Na het goedkeuren kun je op "Nu synchroniseren" klikken om je laatste activiteiten op te halen

Krachttrainingen worden overgeslagen (dat is geen cardio), en activiteiten die al
geïmporteerd zijn worden niet nog eens toegevoegd.

**Al eerder geïmporteerde ritten worden herkend.** Als je eerder de Strava
CSV-export of GPX-bestanden hebt ingeladen, staan dezelfde ritten daar al onder
een ander intern ID. De synchronisatie herkent die (zelfde dag, zelfde sport,
afstand en duur binnen 5%) en vervangt de bestaande versie in plaats van er een
tweede naast te zetten — de Strava-versie is rijker, want die bevat het verloop
binnen de sessie.

Zijn er tóch dubbelen ontstaan, dan ruimt dit ze op:

```bash
npm run dedupe            # proefdraai: laat alleen zien wat het zou doen
npm run dedupe -- --apply # daadwerkelijk opruimen
```

Bij elk paar wordt de rijkste versie behouden (die met verloopdata wint).

### Deel 2 — Webhook (vereist publieke bereikbaarheid)

Nodig is een publiek adres dat naar deze server verwijst. Een Cloudflare Tunnel is
hiervoor de aanbevolen route: geen poorten open op je router, en je kunt het beperken
tot alleen het webhook-pad.

```bash
# op de Pi
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64 -o cloudflared
chmod +x cloudflared && sudo mv cloudflared /usr/local/bin/
cloudflared tunnel login
cloudflared tunnel create trainingscoach
# koppel een hostname aan de tunnel en laat 'm wijzen naar http://localhost:3001
```

Registreer daarna het abonnement bij Strava:

```bash
cd ~/Trainingcoach-app/trainingscoach-server
node scripts/strava-subscription.js create https://jouw-tunnel-adres
node scripts/strava-subscription.js status     # controleren
node scripts/strava-subscription.js delete     # weer opzeggen
```

Strava roept bij het aanmaken direct je callback-URL aan ter verificatie, dus de
server én de tunnel moeten op dat moment draaien.

**Beveiliging:** het wachtwoord op de app is optioneel. Zet daarom in Cloudflare
alleen het pad `/api/strava/webhook` open en houd de rest privé — dat ene endpoint
accepteert niets anders dan een activiteits-ID en geeft nooit data terug.


## Analyse: zoneverdeling en vermogenscurve

Bij het importeren vanuit Strava wordt per sessie afgeleide analysedata berekend
en opgeslagen:

- **Histogrammen** — seconden per hartslagwaarde en per wattage
- **Vermogenscurve** — beste gemiddelde vermogen over 1s t/m 60min

Bewust histogrammen in plaats van ruwe secondedata: een paar honderd getallen per
sessie in plaats van tienduizenden, én je kunt er elke zoneverdeling uit afleiden.
Pas je later je FTP of max. hartslag aan, dan wordt je hele geschiedenis meteen
opnieuw ingedeeld in plaats van vast te zitten aan de zones van toen.

Te zien onder **Analyse** in de app:

| Tabblad | Wat het laat zien |
|---|---|
| Zoneverdeling | Tijd per zone per week — het beeld dat je nodig hebt voor gepolariseerd trainen |
| Vermogenscurve | Beste vermogen per tijdsduur, aller-tijden versus recent, plus een FTP-schatting |
| (planning verhuisd naar het eigen tabblad **Planning**) | |

**Bestaande sessies bijwerken.** Sessies die je vóór deze functie hebt
geïmporteerd missen de histogrammen, waardoor de analyse leeg blijft. Gewoon
opnieuw synchroniseren helpt niet: die slaat ze over als "al geïmporteerd".

Daarom houdt de app per activiteit bij met welke analyseversie hij is verwerkt.
Staat er iets verouderds tussen, dan verschijnt bij **Cardio loggen → Strava** een knop
om het bij te werken. Dat gaat in blokken van 25 vanwege Strava's limiet van 100
verzoeken per kwartier, dus bij een lange historie klik je een paar keer — de
voortgang blijft bewaard.

Voegen we later iets nieuws toe dat uit de ruwe data komt, dan volstaat het om
`ANALYSIS_VERSION` in `src/lib/strava.js` op te hogen; de backfill komt dan
vanzelf weer in beeld.

De FTP-schatting gebruikt een gemeten uurinspanning als die er is, anders 95% van
je beste 20 minuten. Wijkt dat meer dan 15 W af van wat je hebt ingevuld, dan
krijg je een melding — die waarde voedt namelijk ook je vermogenszones en de
TSS-berekening.


## Herstelgegevens (Garmin)

Rusthartslag, HRV en slaap zijn de ontbrekende schakel in de coaching: zonder
herstelcontext kan de coach alleen naar belasting kijken, niet naar of je die
belasting aankunt. Onder **Herstel** in de app voer je die gegevens in, en de
coach vergelijkt ze met je eigen basislijn over de voorgaande drie weken.

Het script haalt ook de hartslag op die je band of horloge de hele dag bijhoudt (één meting per
twee minuten) en zet die bij krachttrainingen waarvan je in de app de klok hebt gebruikt. Daar is
geen knop op de band of bluetooth voor nodig. Zet je in Garmin zelf een krachtactiviteit aan (met
de knop op de band of in Garmin Connect), dan gebruikt de app die: preciezer, en ook zonder klok
in de app. De app koppelt op tijdstip, of zonder klok op dag en moment. Direct na een training zien? Laat de band eerst
synchroniseren en draai `npm run garmin -- --days 1`.

### Handmatig (altijd betrouwbaar)

Vul in wat je hebt. Alleen ingevulde velden worden opgeslagen, dus je kunt een
dag later aanvullen zonder eerdere waarden te overschrijven.

### Automatisch ophalen uit Garmin (fragiel, optioneel)

**Lees dit eerst.** Garmin heeft geen API voor particulieren: het
partnerprogramma vereist een rechtspersoon en wijst persoonlijk gebruik af. De
enige route is een onofficiële bibliotheek, en die is aantoonbaar broos —
in maart 2026 wijzigde Garmin zijn authenticatie, waarna `garth` (waar vrijwel
het hele ecosysteem op leunde, inclusief alle JavaScript-varianten) werd
stopgezet. Alleen de Python-variant is hersteld.

Dat betekent: **dit kan zonder aankondiging stoppen met werken.** Het staat
daarom bewust apart van de rest van de applicatie. Valt het om, dan blijft alles
werken en voer je je gegevens handmatig in.

Installeren op de Pi:

```bash
sudo apt install -y python3-pip python3-venv
cd ~/Trainingcoach-app/trainingscoach-server/scripts
python3 -m venv garmin-venv
./garmin-venv/bin/pip install garminconnect
```

Gebruiken:

```bash
cd ~/Trainingcoach-app/trainingscoach-server
npm run garmin -- --days 7          # laatste 7 dagen ophalen
npm run garmin -- --days 30 --dry-run  # eerst kijken wat er komt
```

De eerste keer vraagt hij om je inloggegevens (en MFA-code indien ingesteld).
Daarna worden alleen tokens bewaard in `~/.garminconnect`, niet je wachtwoord.

**Waar de sessie zit, verschilt per versie.** `garth` is in maart 2026
stopgezet, en sindsdien is de plek waar de ingelogde sessie leeft verschoven:
garminconnect 0.3.8 zet die op `client.client`, oudere versies gebruikten
`client.garth`. Het script probeert de bekende paden op volgorde en valt terug
op zelf wegschrijven.

Ging het bewaren eerder goed en nu niet meer, dan is de bibliotheek
waarschijnlijk weer van vorm veranderd. Zo vind je waar de sessie nu zit:

```bash
./scripts/garmin-venv/bin/python - <<'EOF'
import garminconnect
c = garminconnect.Garmin("x", "y")
print({k: type(v).__name__ for k, v in vars(c).items()})
EOF
```

Zoek in die uitvoer het attribuut van het type `Client` — dat is het pad dat in
`save_tokens()` moet staan. `npm run test:garmin` controleert de bekende vormen,
zonder account of netwerk.

Zo ziet het eruit als het misgaat: elke run meldt "Geen bruikbare opgeslagen
sessie gevonden" en moet dus opnieuw inloggen, waarna Garmin na een paar dagen
je IP-adres blokkeert met een 429. De cron valt dan stil terwijl handmatig
draaien soms nog wel lukt. Zit je al in zo'n blokkade, zet de cron dan tijdelijk
uit: elke mislukte poging verlengt hem.

**Voor automatisch ophalen** heeft het script inloggegevens nodig om de eerste
sessie op te zetten. Zet die in `trainingscoach-server/.env`:

```
GARMIN_EMAIL=jouw@email.nl
GARMIN_PASSWORD=jouwwachtwoord
```

Twee dingen om af te wegen voordat je dat doet:

- **Je wachtwoord staat dan leesbaar op de Pi.** Het bestand staat in
  `.gitignore`, dus het komt niet in je repo terecht, maar wie bij de Pi kan
  komen kan het lezen. Beperk de rechten met `chmod 600 .env`.
- **Lukt het bewaren van de sessie niet**, dan logt elke run opnieuw in, en dat
  is precies wat Garmin's blokkade (429) uitlokt. Eén keer per dag is doorgaans
  geen probleem; vaker vragen om problemen. Werkt het bewaren wel, dan raakt de
  cron de inlogpagina helemaal niet meer.

Heb je tweestapsverificatie aan, dan werkt automatisch ophalen sowieso niet —
een cron-taak kan die code niet invullen.

Zonder deze gegevens draait het script gewoon handmatig, en stopt het vanuit
cron met een nette uitleg in plaats van een foutmelding.

Automatisch elke ochtend, via `crontab -e`:

```
0 9 * * * cd ~/Trainingcoach-app/trainingscoach-server && npm run garmin -- --days 3 >> ~/garmin-fetch.log 2>&1
```

En om ook een kwartier na een krachttraining op te halen, en met de knop bij Loggen > Cardio, een
tweede regel eronder:

```
* * * * * cd ~/Trainingcoach-app/trainingscoach-server && ./scripts/garmin-venv/bin/python scripts/garmin-fetch.py --days 2 --op-verzoek >> ~/garmin-fetch.log 2>&1
```

Die vraagt elke minuut aan de app of er iets te doen is en stopt anders meteen, zonder contact met
Garmin. Hij gebruikt alleen de bewaarde sessie en logt nooit zelf opnieuw in.

Negen uur is bewuster gekozen dan zeven: je horloge synchroniseert de nacht
meestal pas als je 's ochtends je telefoon oppakt, dus vroeger draaien levert
vaak nog niets op. `--days 3` haalt de laatste drie dagen op, zodat een gemiste
run zichzelf inhaalt.

Wat het ophaalt: rusthartslag, HRV, slaapduur en -score, Body Battery, stress,
en gewicht + vetpercentage van een Index-weegschaal.

### Bekende valkuilen

**Ontbrekende velden.** Garmin verplaatst velden tussen endpoints, en op
persoonlijke accounts geven `get_stats`, `get_user_summary` en `get_rhr_day`
een 403 terug. De gegevens zitten daarom elders:

| Waarde | Komt uit |
|---|---|
| Slaapduur | `get_sleep_data` |
| Rusthartslag | `get_sleep_data` (bovenin het antwoord, niet in `dailySleepDTO`) |
| Stress | `get_stress_data` |
| Body Battery | `get_body_battery` (uit `bodyBatteryValuesArray`) |
| HRV | `get_hrv_data`, alleen als je horloge dit meet |

Klopt er iets niet, draai dan `scripts/garmin-fields.py`. Dat toont per endpoint
welke velden Garmin nu daadwerkelijk teruggeeft, zodat de toewijzing te
corrigeren is zonder gokken.

**"Display name is not set"** — dit is geen instelling die je zelf kunt
aanzetten. Garmin heeft de instelbare weergavenaam vervangen door een vast
profiel-ID; nieuwere accounts hebben dat veld simpelweg niet meer. De
bibliotheek gaat nog uit van het oude model.

Het script haalt de naam daarom zelf op uit je profiel en vult hem in voordat
het gegevens ophaalt. Lukt dat niet, dan blijven alleen rusthartslag, Body
Battery en stress leeg — slaap, HRV en gewicht komen gewoon binnen.

**"De sessie kon niet bruikbaar worden opgeslagen"** — de automatische taak kan dan niet
inloggen (cron heeft geen terminal), dus die faalt elke ochtend. Het script toont welke manieren het geprobeerd heeft. Sinds garth in maart 2026
is stopgezet schrijft de ingebouwde opslag lege bestanden weg; het script valt
daarom terug op het zelf uitlezen en wegschrijven van de tokens. Controleer na
een run dat `~/.garminconnect` bestanden bevat die **niet** 0 bytes groot zijn —
lege bestanden zien er goed uit maar werken niet.

### Als het niet werkt

**"429 — IP rate limited by Garmin"**
Garmin heeft je IP-adres tijdelijk geblokkeerd. Dit is hun botbeveiliging en
staat los van deze code. Wacht een uur en probeer opnieuw — en probeer vooral
NIET herhaaldelijk in te loggen, want dat verlengt de blokkade alleen maar.

Zodra een login lukt worden de tokens opgeslagen in `~/.garminconnect`, waarna
volgende runs de login helemaal overslaan. Het risico op rate limiting zit dus
vooral bij die eerste keer.

**Andere loginfouten**
Probeer eerst `./scripts/garmin-venv/bin/pip install --upgrade garminconnect`.
Helpt dat niet, dan heeft Garmin waarschijnlijk opnieuw iets gewijzigd en moet
je wachten tot de bibliotheek is bijgewerkt.

In beide gevallen: handmatige invoer bij **Herstel** blijft gewoon werken. Dat
is precies waarom deze twee dingen los van elkaar staan.


## Planning: voorstellen beoordelen in plaats van blind overnemen

Coachvoorstellen komen binnen als **voorstel**, niet als vaststaand plan. Dat
lost twee problemen op die er eerst in zaten:

1. **Stapelen.** Twee keer om advies vragen zette voorheen twee overlappende
   weken naast elkaar. Nu vervangt nieuw advies eerdere voorstellen die je niet
   hebt geaccepteerd; wat je al accepteerde blijft staan.
2. **De coach werkte blind.** De payload bevatte je planning niet, dus hij stelde
   elke keer een verse week voor alsof er niets lag. Nu krijgt hij
   `huidigePlanning` mee, met de instructie erop voort te bouwen in plaats van
   eroverheen — en om niet twee zware dagen achter elkaar te zetten.

### De middenweg: interactief, maar stabiel

Een plan werkt alleen als het blijft staan. Drie mechanismen zorgen dat de coach
kan bijsturen zonder je week telkens te herschrijven:

| Mechanisme | Wat het doet |
|---|---|
| **Vastzetten** (slotje) | Een sessie die vaststaat — clubrit, vaste afspraak. De coach stelt op die dag niets voor en kan hem niet vervangen. |
| **Wijziging vs. nieuw** | Staat er al iets op een dag, dan komt een voorstel binnen als *wijziging*, met oude en nieuwe invulling naast elkaar. Je ziet dus wat je zou opgeven. |
| **Afwijzingen onthouden** | Wijs je iets af, dan krijgt de coach dat mee — inclusief eventuele reden — zodat hij niet volgende week hetzelfde voorstelt. |

Daarbovenop krijgt de coach de instructie dat stabiliteit vóór optimalisatie
gaat: lege dagen aanvullen, gevulde dagen met rust laten, en als hij tóch iets
wil wijzigen daar expliciet een reden bij noemen.

**Je planning verandert nooit vanzelf.** Doe je niets met een voorstel, dan
blijft alles zoals het was. Je kunt ook zelf trainingen inplannen zonder de coach.

Uitgevoerde trainingen worden automatisch afgevinkt tegen je logs — je hoeft
niets bij te houden. **Een afgeronde training toont meteen wat het werd:**
afstand, tijd, hartslag, vermogen en hoogtemeters bij cardio; de gedane
oefeningen en RPE bij kracht. Bij een cardiosessie staat er een knop
"Bekijk analyse" die het volledige sessiedetail opent — dezelfde behandeling die
een gereden evenement krijgt. Gaat een training niet door, dan kun je hem zelf op
**Overslaan** zetten, ook als de dag nog loopt: 's ochtends al besluiten dat het
niet doorgaat is normaal, en wachten tot middernacht helpt niemand.

**Een verplaatsing is een bewuste keuze, en de coach weet dat.** Verplaats je een
training, dan onthoudt de app niet alleen de nieuwe dag maar ook welke dag je
daarmee hebt vrijgemaakt. De coach krijgt beide te zien en vult die vrijgekomen
dag niet automatisch weer op — anders zou hij je herschikking meteen ongedaan
maken. Wil hij er toch iets voorstellen, dan moet hij de reden erbij zeggen.

**Verplaatsen** kan met het kalender-icoon: kies een andere dag en de sessie
verhuist mee, inclusief omschrijving en de koppeling met het coachantwoord
waaruit hij komt. Verplaats je naar een dag waarop je al getraind hebt, dan
wordt hij meteen afgevinkt. Het kan ook met een overgeslagen training, om hem in
te halen; hij staat dan weer op gepland en telt niet meer als gemist. Een dag die
voorbij is en waarop je niet trainde, kun je niet kiezen.

**Automatisch afvinken is soepel in het matchen.** De coach schrijft
"Fietsen (Herstel)" terwijl Strava een kale "Fietsen" logt — dat telt gewoon als
dezelfde sessie. En heb je gefietst terwijl er hardlopen gepland stond, dan is
dat een gewisselde training, geen gemiste: het telt als gedaan. Een wandeling
vervangt een andere training pas als de dag voorbij is. Tot die tijd blijft de
training staan, zodat je na een ommetje nog gewoon kunt starten.

Een handmatige keuze wint altijd van de automaat. Train je toch nog nadat je iets
op overgeslagen hebt gezet, dan blijft je keuze staan — met **Ongedaan maken**
zet je hem terug op gepland, waarna hij alsnog automatisch wordt afgevinkt.


## Krachttraining en de coach

De coach ziet je krachttrainingen wel degelijk, maar het is goed te weten wat
daar precies mee gebeurt:

**Wat de coach krijgt:**
- Je laatste 8 sessies met alle oefeningen, gewichten en herhalingen
- Progressie per oefening sinds je eerste log
- `krachtcontext`: hoe lang geleden je voor het laatst trainde, welke oefeningen
  dat waren, en hoeveel sessies je deed in de afgelopen 7 en 28 dagen

**Wat de coach daarmee doet:** hij plant geen zware intervalsessie of lange
duurrit op de dag na een beentraining. Bovenlichaamwerk is veel minder
beperkend, dus daar wordt anders mee omgegaan.

**Kracht telt mee in fitheid, vermoeidheid en vorm.** Een krachttraining wordt
omgerekend als uren × RPE × 10: een uur op RPE 7 is 70 punten. Dat is een
schatting, want kracht heeft geen vermogensmeter, maar niets meetellen maakte van
elke krachttraining een rustdag. Ontbreekt de RPE of de duur, dan geldt je eigen
mediaan (vanaf drie ingevulde trainingen); is die er niet, dan telt de training
niet mee.

**Zonder vermogensmeter** (wandelen, een rit zonder meter) komt de belasting uit
je hartslag, gerekend vanaf je rusthartslag. Een uur op je drempel is 100 punten,
een uur rustig wandelen ongeveer 25. Zonder hartslag telt zo'n training niet mee.

**Niet te snel opbouwen.** Een voorstel wordt omgerekend naar punten
(`lib/planBelasting.js`). Komt een periode van zeven dagen boven wat je gewend
bent plus 30% (en minstens 100 punten), dan moet de coach het lichter maken.

**Geschatte FTP** komt alleen uit een rit waarin je hartslag lang genoeg op
drempelniveau zat, of als je meer leverde dan je ingevulde FTP
(`lib/vermogen.js`). Uit rustige ritten volgt geen schatting.

**Hoe zwaar het voelde (RPE).** Ook bij cardio in te vullen. Een rit wordt
vergeleken met minstens drie eigen ritten van dezelfde sport, zwaarte en duur
(`lib/gevoel.js`); twee keer op rij minstens 1,5 punt zwaarder is een signaal.
Is er niets gemeten, dan telt de belasting als uren x RPE x 10.

**Pauze.** Een periode zonder training (Planning, knop Pauze). De geplande
trainingen blijven staan maar tellen niet als overgeslagen, de coach plant er
niets in en signalen staan dan stil (`lib/pauze.js`).

**Vorm vooruit.** `GET /api/planned/vooruit` rekent met de planning en de schets
van het blokplan uit met welke vorm je elke dag begint, tot het eerstvolgende
evenement (`lib/vormVooruit.js`). Zonder slaap, want die is niet te voorspellen.

**Weekterugblik.** `GET /api/week?datum=` geeft plan, uitvoering, belasting en
krachtrecords; `POST /api/week/:datum/oordeel` vraagt de coach om een oordeel en
bewaart het. Dat telt mee in je daglimiet.

**Vorm is training plus herstel.** Bij fitheid min vermoeidheid (TSB) komt wat je
slaap, nachthartslag en HRV eraan veranderen ten opzichte van je eigen normaal
van vier weken: van -20 tot +5 punten. Dat normaal is de mediaan, met de mediane
afwijking als maat voor wat gewoon schommelt (`eigenNormaal`). Zo verschuift één
extreme nacht je normaal niet vier weken lang. Scherm Herstel en de signalen
gebruiken dezelfde maat. Startpagina, coach, signalen en het
oordeel per training gebruiken hetzelfde getal (`computeForm` in
`calculations.js`). De gewichten staan in `computeRecoveryEffect` en zijn een
keuze, geen gemeten wet.

**Optioneel: duur en RPE.** Vul je bij een krachttraining de duur en een
zwaarte-inschatting (RPE 1–10) in, dan berekent de app sRPE (duur x RPE) — de
gangbare maat voor krachtbelasting zonder vermogensmeter. De coach gebruikt dat
om je krachtweken te vergelijken, afgezet tegen de week ervoor —
een sprong van meer dan ~30% is reden om cardio rustiger te plannen. Vul je het
niet in, dan blijft sRPE leeg.

Je ziet sRPE zelf terug in **Geschiedenis → Belasting**, als weekbalken onder de
cardiografiek. Bewust een aparte grafiek: sRPE en TSS zijn verschillende
eenheden en horen niet op één as. Sessies zonder duur of RPE tellen wel mee als
sessie, maar niet in de sRPE-som, zodat "wel getraind, niet beoordeeld" niet als
rustweek leest.

**Een gelogde training corrigeren.** In **Geschiedenis → Kracht** opent het
potloodicoon de sessie opnieuw: gewichten, herhalingen, sets, duur, RPE, datum
en moment zijn aan te passen, en een vergeten oefening uit je schema kun je
alsnog toevoegen. De sessie behoudt daarbij zijn id, zodat een correctie een
afgevinkte planning niet losklikt.

In het tabblad **Planning** zie je je gelogde krachttrainingen tussen de
cardiovoorstellen staan, zodat je week compleet is.


## Planning: kracht én cardio, verder vooruit

De coach plant nu beide disciplines. Naast `cardioVoorstel` levert hij ook
`krachtVoorstel`, gebaseerd op het schema dat je bij **Schema** hebt opgegeven.

**Jij bepaalt wanneer, de coach bepaalt wat.** Per trainingsdag in je schema vink je aan op
welke weekdag(en) je die doet — dezelfde training twee keer per week kan gewoon.
De coach plant die dag dan exact daar, en verzint er geen eigen rotatie omheen,
ook niet als een andere volgorde hem theoretisch beter lijkt. Alleen bij een
duidelijk signaal (zoals oververmoeidheid) mag hij afwijken, en dan moet hij de
reden expliciet benoemen.

Vink je geen weekdagen aan, dan mag de coach zelf een verstandige verdeling
voorstellen op basis van je recente logs.

De cardio wordt afgestemd op je vaste krachtdagen in plaats van andersom: staat
er dinsdag een zware beentraining, dan plant hij geen zware rit op woensdag.

**Kracht en cardio op dezelfde dag botsen niet.** Conflictdetectie werkt per
discipline, want een gymsessie plus een rit is een normale dubbele dag.

**Afvinken kijkt naar de juiste bron:** cardioplannen worden gematcht tegen je
cardiologs, krachtplannen tegen je krachtlogs. Doe je Dag A terwijl Dag B
gepland stond, dan telt dat gewoon als gedaan — een gewisselde schemadag is geen
gemiste training.

**Bladeren.** Het Planning-tabblad toont twee weken tegelijk, met knoppen om
vooruit en terug te gaan. Handig, want de coach plant regelmatig drie weken
vooruit en dat paste niet in een vast venster.


## Je week vullen zonder de coach

Heb je vaste dagen in je schema staan, dan hoeft daar geen AI aan te pas te
komen. In het tabblad **Planning** staat de knop **"Vul aan vanuit mijn schema"**,
die de zichtbare periode vult met je vaste krachtdagen en cardiomomenten.

Twee eigenschappen die dit veilig maken:

- **Het vult alleen lege plekken.** Bestaande sessies — geaccepteerde
  coachvoorstellen, zelf ingeplande trainingen, vastgezette afspraken — worden
  nooit overschreven.
- **Twee keer klikken is onschadelijk.** De tweede keer voegt niets toe.

De coach bouwt daar vervolgens op voort in plaats van naast: hij vult aan wat
ontbreekt en stelt alleen wijzigingen voor als daar een reden voor is.

## Tijdstip van trainen

Per trainingsdag (kracht) en per cardiomoment kun je een tijdstip opgeven:
ochtend, middag of avond. Dat is geen cosmetisch detail — de coach rekent
daarmee de werkelijke hersteltijd uit in plaats van in hele dagen te denken.

Een avondtraining gevolgd door een ochtendsessie geeft ongeveer twaalf uur
herstel; dezelfde twee sessies andersom ruim zesendertig. De coach plant dus geen
zware ochtendrit na een zware avondtraining, ook al staan ze op verschillende
dagen. Vul je geen tijdstip in, dan rekent hij met hele dagen.


## Wat de coach met je krachttraining doet

De vaste dagen liggen vast, maar dat betekent niet dat de coach er verder niets
mee doet — de invulling is juist zijn werk:

- **Concrete gewichten.** Hij krijgt per oefening je laatst gelogde sets mee, dus
  hij kan zeggen "squat 3x5 op 102,5 kg, 2,5 kg meer dan vorige week" in plaats
  van iets vaags. Haalde je je herhalingen niet, dan ziet hij dat ook.
- **Stagnatie signaleren.** Blijft een oefening meerdere sessies hangen, dan
  benoemt hij dat en stelt hij iets voor: herhalingen aanpassen, een week
  terugschakelen, of aandacht voor techniek.
- **Afstemmen op de week.** Staat er een lange rit kort na een krachtdag, dan
  stelt hij een lichtere variant voor — minder volume, verder van falen af — in
  plaats van de sessie te schrappen.
- **Deload adviseren.** Wijzen je herstelgegevens of trainingsbelasting op
  oververmoeidheid, dan mag hij een lichtere week of het overslaan van een sessie
  adviseren. Maar alleen bij een duidelijk signaal, en altijd met de reden erbij,
  zodat je zelf kunt beoordelen of je het ermee eens bent.

Zo'n voorstel komt binnen als **wijziging** op de sessie die er al staat, met de
oude en nieuwe invulling naast elkaar. Je planning verandert pas als je
accepteert.


## Automatische planning

De coach kan uit zichzelf naar je gegevens kijken, in plaats van dat je er elke
keer om moet vragen. Aan te zetten bij **Schema → Coach**; standaard staat alles
uit.

**Wat er automatisch kan draaien:**

| | Wanneer | Waarvoor |
|---|---|---|
| **Wekelijkse planning** | Vaste dag en tijd, bijv. zondagavond | Je komende week inplannen — voorspelbaar ritme |
| **Bij een signaal** | Alleen als er iets afwijkt | Tussentijds bijsturen wanneer dat nodig is |

**De signalen** (allemaal gemeten tegen je eigen basislijn, niet tegen absolute
waarden):

- Vorm te laag voor je fitheid (training en herstel samen; grens tussen -15 en -25) — flink opgebouwde vermoeidheid
- Tien dagen erg uitgerust voor je fitheid (grens tussen +4 en +20) — ruimte om op te bouwen
- Rusthartslag twee dagen op rij minstens 5 slagen boven je basislijn
- HRV twee dagen op rij onder 90% van je basislijn
- Drie nachten op rij minstens 45 minuten korter geslapen dan normaal
- Twee of meer gemiste sessies in een week
- Een evenement binnen veertien dagen

Een wachttijd (standaard 3 dagen) voorkomt dat hetzelfde signaal dagelijks
terugkomt. Verschijnt er een *ander* signaal, dan mag dat wel meteen — er is dan
iets nieuws te melden.

**Waar het landt:**

- **Voorstellen** komen in het tabblad **Planning**, met een teller in het
  zijmenu zodat je ziet dat er iets klaarstaat
- **De onderbouwing** staat in het tabblad **Coach**, gemarkeerd als automatisch,
  met de aanleiding erbij ("Je vorm is -29")

**Wat er niet gebeurt:** niets wordt automatisch geaccepteerd. Vastgezette
sessies blijven ongemoeid, geaccepteerde plannen worden niet overschreven, en
eerdere afwijzingen blijven meetellen. Precies dezelfde regels als wanneer je
zelf een vraag stelt.

Bij **Schema → Coach** zie je ook welke signalen er op dít moment zijn, zodat je
kunt beoordelen of de drempels bij je passen voordat je iets aanzet. En met "Nu
weekplanning maken" test je de opzet zonder tot zondag te wachten.


## Evenementen in de planning

Geplande evenementen staan nu ook in het Planning-tabblad, op hun eigen dag, met
het vlag-icoon. Daarnaast verschijnt bovenaan altijd een aftelling naar het
eerstvolgende evenement — ook als dat buiten de zichtbare twee weken valt, want
juist dan vergeet je makkelijk dat het eraan komt. Binnen veertien dagen kleurt
die melding om, als signaal dat het tijd is om af te bouwen.

**Gereden evenementen worden gekoppeld aan de rit.** Staat er een cardiosessie
op de dag van een evenement, dan toont de planner meteen het resultaat —
afstand, tijd, hoogtemeters, hartslag en vermogen — met een knop om door te
klikken naar het volledige verloop in Geschiedenis. Reed je die dag meerdere
keren, dan telt de langste rit als het evenement.

De coach kiest zijn planningshorizon nu op basis van je evenementen: staat er een
evenement binnen drie weken, dan plant hij door tot en met die dag, zodat je de
hele opbouw en afbouw in één keer ziet.


## Sessiedetail: analyse en beoordeling per training

Klik op het vergrootglas bij een cardiosessie (in Geschiedenis) of op "Bekijk de
rit" bij een gereden evenement, en je krijgt alles over die ene training:

- **Kerncijfers** — afstand, tijd, snelheid, hartslag, vermogen, W/kg, TSS, hoogtemeters
- **Verloop** — hartslag en vermogen over de sessie
- **Cardiac drift** — eerste versus tweede helft. Loopt je hartslag op terwijl je
  vermogen daalt, dan wordt dat expliciet benoemd als vermoeidheidssignaal
- **Tijd per zone** — uit het opgeslagen histogram
- **Vergelijking** — eerdere sessies van vergelijkbare afstand (binnen 20%), zodat
  "sneller dan eerder" ergens op slaat. Een ritje van 20 km wordt niet naast een
  tocht van 216 km gelegd
- **Beste vermogen** binnen deze sessie, per tijdsduur

Daaronder kun je de coach om een **beoordeling van deze sessie** vragen. Hij
krijgt exact dezelfde cijfers als op je scherm staan, plus de vergelijkbare
eerdere sessies en het bijbehorende evenement met je gestelde doel.

Die beoordeling wordt bewaard: de rit verandert niet, dus opnieuw vragen zou
tokens kosten voor hetzelfde antwoord. Met "Opnieuw beoordelen" forceer je een
nieuwe.


## Je schema laten ontwerpen door de coach

De coach werkte tot nu toe altijd *binnen* het schema dat je zelf had gemaakt: hij
vulde de weken in, stelde sessies voor en lette op je belasting. De laag eronder —
welke trainingsdagen bestaan er, met welke oefeningen, sets en herhalingen — was
handwerk. Bovenaan het tabblad **Schema** kan de coach dat nu ook voorstellen.

### Doelen als uitgangspunt

Een schema volgt uit wat je ermee wilt, dus dat is het eerste dat wordt vastgelegd
(tabel `training_goals`, één rij, net als `profile`):

| Veld | Waarom het uitmaakt |
|---|---|
| `goal` | Het doel in je eigen woorden. Zonder dit is elk schema een gok |
| `focus` | Kracht, cardio of allebei — bepaalt welke discipline ondersteunend is |
| `strength_days_per_week`, `cardio_days_per_week` | Wat je werkelijk kunt, niet wat ideaal zou zijn |
| `session_minutes` | Een sessie van tien oefeningen past niet in drie kwartier |
| `available_weekdays` | Is dit gevuld, dan mag er buiten die dagen niets gepland worden |
| `equipment` | Geen beenpers voorstellen als je thuis met dumbbells traint |
| `experience` | Bepaalt volume, complexiteit en opbouwsnelheid |
| `limitations` | Blessures en oefeningen die je wilt vermijden |

Deze randvoorwaarden staan in de prompt als harde eisen, niet als wensen.

### Wat de coach verder meekrijgt

Naast de doelen: je huidige schema, je langetermijnsamenvattingen voor kracht en
cardio, je laatste vijf krachtsessies met gewichten, de berekende trainingsbelasting
(CTL/ATL/TSB), je herstelgegevens, je gewicht, je geplande evenementen — en
`watDeClientEchtDoet`: hoeveel kracht- en cardiosessies je de afgelopen acht weken
gemiddeld per week hebt gedaan, en op welke weekdagen.

Dat laatste is er expres bij. Een schema met vijf krachtdagen is waardeloos voor
iemand die er al twee maanden twee haalt, en dat is niet af te lezen aan het schema
zelf — alleen aan de logs.

De prompt stuurt bewust op **continuïteit boven vernieuwing**: oefeningen die lopen
blijven staan, met exact dezelfde naam, zodat je opgebouwde referentiegewichten en de
"vorige sessie"-weergave bij het loggen blijven werken. Alleen wat een aanwijsbaar
probleem oplost mag veranderen, en met opgaaf van reden.

### Een voorstel, geen wijziging

Wat terugkomt wordt opgeslagen als voorstel (`schema_proposals`) en nooit
automatisch toegepast:

1. **Alles wordt eerst opgeschoond.** `lib/schemaProposal.js` behandelt het antwoord
   als onbetrouwbare invoer: onbekende weekdagen vallen af, sets en herhalingen
   worden begrensd, dagen zonder naam of zonder oefeningen verdwijnen, id's worden
   hier gegenereerd (niet door het model, want dat zijn databasesleutels), en een
   leeg voorstel wordt geweigerd in plaats van je schema te wissen.

   **Vaste afspraken worden teruggezet.** Trainingsdagen en cardiomomenten met een slotje
   (`schema_days.locked` / `schema_cardio_days.locked`) zijn buiten de app afgesproken.
   Laat een voorstel zo'n dag vervallen, verplaatst het hem, of zet het hem op een ander
   tijdstip, dan wordt de afspraak in zijn oude vorm teruggezet en komt dat als correctie
   terug. De inhoud blijft wel aan de coach — dat is precies de rolverdeling die de rest van
   de app ook aanhoudt: de sporter bepaalt wanneer, de coach bepaalt wat. Het slot verhuist
   daarbij mee naar wat er na het accepteren op die dag staat, anders zou één keer een
   voorstel overnemen je afspraak stilletjes losmaken. Een vastgezette dag telt bovendien
   altijd als beschikbaar: een afspraak waarvoor je tijd hebt vrijgemaakt zegt meer dan een
   vakje dat je misschien vergeten bent aan te vinken.

   **Je beschikbare dagen worden hier afgedwongen, niet alleen gevraagd.** De prompt
   noemt ze als harde eis en een model plande er tóch een training op een maandag die
   nooit was aangevinkt. Weekdagen buiten je beschikbaarheid worden daarom verwijderd,
   en elke verwijdering komt als correctie terug in het voorstel — zichtbaar, want een
   trainingsdag die daardoor zonder weekdag komt te staan moet jij een dag geven. Er
   wordt bewust géén andere dag voor je gekozen: dat veld bestaat juist omdat jij
   bepaalt wanneer je traint.
2. **Je ziet het verschil vóór je iets accepteert** — welke dagen erbij komen,
   welke wijzigen, welke vervallen, en welke oefeningen uit je schema zouden
   verdwijnen. Dat laatste staat er expliciet bij: je gelogde trainingen blijven
   bestaan, maar het schema biedt die oefening niet meer aan.
3. **Overnemen is omkeerbaar.** Het schema zoals het was gaat als momentopname mee
   in `previous_schema_json`, en één knop zet het terug. Je persoonlijk profiel
   (max. hartslag, rusthartslag, FTP) wordt nooit aangeraakt: dat zijn meetgegevens
   over jou, geen onderdeel van het ontwerp.
4. **Afwijzen met reden werkt door.** De reden gaat mee in de volgende aanvraag, dus
   "te veel dagen, ik haal er hooguit drie" levert geen identiek plan een week later.

Er staat er hooguit één open: een nieuw voorstel zet het vorige op `vervangen`.
Twee openstaande schema's zouden twee antwoorden zijn op de vraag wat je moet doen.

### Endpoints

```
GET    /api/coach/goals
PUT    /api/coach/goals
GET    /api/coach/schema-proposals
POST   /api/coach/schema-proposals            { question? }   -> nieuw voorstel
POST   /api/coach/schema-proposals/:id/accept                 -> past het schema toe
POST   /api/coach/schema-proposals/:id/undo                   -> zet het oude schema terug
POST   /api/coach/schema-proposals/:id/decline { reason? }
DELETE /api/coach/schema-proposals/:id
```

De automatische coachruns raken je schema niet aan: die maken weekvoorstellen in de
planning. Een schemavoorstel komt er alleen als je er zelf om vraagt — een schema dat
vanzelf verandert is precies het tegenovergestelde van waar een schema voor dient.


## De coach onthoudt jullie gesprek

Elke consultatie was een losstaande aanroep: de vraag ging met een berg trainingsdata
naar het model en verder niets. Dat werkt prima voor "hoe staat mijn belasting ervoor",
want dat antwoord zit in de cijfers. Maar een vervolgvraag — *"waarom stelde je dat
voor?"*, *"en als ik dat naar woensdag verplaats?"* — had geen aanknopingspunt. Het
model wist niet wat "dat" was en antwoordde iets aannemelijks in plaats van iets
kloppends. Precies het soort fout dat je pas opmerkt als je erop let, want het klínkt
als een antwoord.

De antwoorden stonden al die tijd al in `coach_history`; ze gingen alleen nooit terug
mee. Nu wel, als `eerderGesprek` in de payload:

- **de laatste vijf beurten**, oudste eerst, want een gesprek leest vooruit;
- **niet ouder dan drie weken** — daarboven is het geen lopend gesprek meer;
- per beurt: de vraag van de cliënt, jouw analyse, tips, waarschuwing en de trainingen
  die je voorstelde. Dat laatste is essentieel: zonder de voorstellen is "dat" nog
  steeds niets;
- automatische runs gaan mee met hun aanleiding erbij, want de coach zei die dingen
  ook, en "je zei dat ik het rustig aan moest doen" kan daarnaar verwijzen.

Lange antwoorden worden ingekort (met een `…`, zodat het zichtbaar afgekapt is en niet
stilletjes). Vijf beurten met korte velden is genoeg om een verwijzing te kunnen volgen
zonder dat elke vraag een maandoverzicht meesleept — dat kost tokens, en er zit een
kostenrem op deze aanroepen.

De prompt legt drie dingen op: zoek de betekenis van een verwijzing in `eerderGesprek`
in plaats van te raden, en zeg eerlijk dat je het niet weet als het er niet in staat;
herhaal een eerdere tip niet woordelijk maar bouw erop voort; en — het belangrijkste —
**de berekende cijfers gaan altijd voor op je eigen eerdere uitspraken.** Wat de coach
vorige week zei is geen bewijs van hoe het er nu voor staat. Verandert het advies, dan
moet hij zeggen dát hij van gedachten verandert en waarom, want een coach die zonder
uitleg iets anders zegt dan vorige week is niet te volgen.


## Restanten van een vervangen advies

Een coachantwoord raakt alleen de dagen die het zelf noemt. Dat is bewust: een plan dat
bij elke vraag herschreven wordt is geen plan, en de hele planner rust op de belofte dat
er niets verandert zonder dat je het accepteert.

Het onbedoelde gevolg was dat een training uit een ouder advies bleef staan op een dag
die het nieuwe advies leeg liet. Je volgt dan keurig het nieuwe plan, en er staat nog
een rit op maandag die nergens meer bij hoort — de planning lijkt zo de coach tegen te
spreken.

Bij het accepteren van een plan wordt daarom uitgerekend wat er blijft liggen: sessies
die nog openstaan, niet vastgezet zijn, uit een *ander* coachantwoord komen, en tussen
vandaag en de laatste dag van het nieuwe plan vallen. Die krijgen `superseded_by` en
worden in de planner gemarkeerd als "ouder advies", met per sessie "toch doen" of
"verwijderen", en bovenaan een balk om ze in één keer op te ruimen.

**Ze worden gemarkeerd, niet verwijderd.** De sessie blijft staan waar hij stond; er
verandert niets tot je zelf kiest. Automatisch wissen zou precies de belofte breken waar
de rest van de planner op gebouwd is.

Bewust buiten schot: vastgezette sessies (een afspraak is nooit een restant), sessies
uit je eigen schema (`source_coach_entry_id` is dan leeg — dat is jouw indeling, geen
vervangen advies), en alles wat al gedaan of overgeslagen is; geschiedenis veroudert
niet. Verplaats je een gemarkeerde sessie zelf, dan vervalt de markering: je hebt hem
dan net geclaimd.

Accepteer je één voor één in plaats van met "Alles accepteren", dan gebeurt hetzelfde —
de restanten worden pas bepaald zodra het laatste voorstel uit dat antwoord is
afgehandeld, zodat er niets wordt gemarkeerd terwijl je nog aan het beslissen bent.


## Vergelijken over verschillend terrein

Bij een sessie zie je eerdere ritten van vergelijkbare afstand, zodat "sneller dan vorige
keer" ergens op slaat. Afstand alleen bleek daarvoor te grof: vijftig kilometer over een
dijk en vijftig kilometer door het heuvelland zijn dezelfde afstand en twee heel andere
ritten. Een heuvelrit werd zo vergeleken met drie vlakke ritten en leek zes km/u trager —
wat als vormverlies leest terwijl het gewoon het parcours was.

De maat is nu **hoogtemeters per kilometer**:

- kandidaten worden nog steeds op afstand gefilterd (binnen 20%), maar daarna
  **gerangschikt op hoe dicht het klimwerk bij elkaar ligt**, met de meest recente eerst
  bij gelijke geschiktheid;
- terrein heet vergelijkbaar bij een verschil van ≤ 3 hm/km óf ≤ 30% relatief. Allebei is
  nodig: 1 tegen 4 hm/km is relatief een factor vier maar in de benen niets, en 14 tegen
  18 ligt relatief dicht bij elkaar maar zijn twee andere ritten;
- het gemiddelde waar je tegen wordt afgezet gebruikt **alleen de ritten over vergelijkbaar
  terrein**. Een gemiddelde over vlak én heuvelachtig is een getal waar niets uit volgt;
- ritten over ander terrein blijven wel in de tabel staan — op vermogen zijn ze nog prima
  bruikbaar — maar zijn gemarkeerd als "ander terrein", met ↑hm, hm/km, NP en W/kg erbij.

Er wordt bewust **geen** hoogtegecorrigeerde snelheid uitgerekend. Dat vraagt om aannames
die deze data niet dragen, en een verzonnen correctiefactor is erger dan een eerlijk
"deze twee zijn niet te vergelijken op snelheid, kijk naar vermogen". Waar vermogen
beschikbaar is, is Normalized Power de eerlijke maat over verschillend terrein: die weegt
de pieken op de klimmetjes mee.

Heeft de rit zelf geen hoogtemeters, dan verandert er niets aan het oude gedrag: dan valt
er niets op terrein te sorteren en blijft het de meest recente eerst. Een rit met onbekend
klimwerk dringt niet voor op een rit waarvan we wél weten dat hij vergelijkbaar is.

Dezelfde cijfers gaan naar de coach bij "beoordeel deze sessie", met de opdracht om nooit
snelheden te vergelijken zonder het klimwerk ernaast te leggen.


## Het coachadvies waar je het nodig hebt

De coach geeft per krachtsessie een concrete invulling — met welk gewicht je begint,
welke oefening een set minder krijgt, wanneer je niet tot falen gaat. Die tekst stond
alleen in het Coach- en Planning-tabblad. Bij **Kracht loggen**, het scherm dat je in de
sportschool openhebt, zag je hem niet: precies daar waar je hem nodig hebt was hij weg.

Het advies voor de gekozen datum staat nu bovenaan dat tabblad. Bron is de planning
(`planned_sessions` met `discipline = 'kracht'`), dus het is het advies dat je zelf hebt
geaccepteerd, niet een los voorstel dat er nog ligt. Staat er voor die dag niets, dan
zie je wanneer het eerstvolgende advies wel is — anders lijkt het alsof de coach niets
over je krachttraining heeft gezegd.

De trainingsdag wordt daarbij automatisch op het advies gezet, zolang je zelf nog geen
dag hebt gekozen. Kies je wél iets anders, dan blijft die keuze staan en meldt het scherm
alleen dat het advies bij een andere dag hoort — niet corrigeren, wel benoemen.

Het advies wordt bewust niet per oefening uitgesplitst. Dat zou betekenen dat vrije tekst
uit elkaar geplukt wordt op oefeningnaam, en een verkeerd toegewezen gewicht is erger dan
één alinea die je zelf leest.

## Rusttimer

Bij het loggen staat een timer voor de rust tussen sets: presets van 1 tot 3 minuten, een
piep en een trilling als de tijd om is, en de gekozen rusttijd wordt onthouden.

Twee dingen die de moeite waard zijn om zo te houden:

- **Eén timer, twee plekken.** Hij staat groot boven de oefeningen en als knopje achter
  elke set. Dat zijn geen losse timers: ze delen dezelfde state (module-niveau in
  `shared/RestTimer.jsx`), want een knopje bij set 3 dat een andere timer start dan die
  je bovenaan ziet aftellen is een valstrik.
- **Aftellen op een eindtijdstip**, opgeslagen in `localStorage`, niet op een teller die
  per seconde omlaag gaat. Ga je tussendoor naar een ander tabblad of dimt je scherm, dan
  loopt de rust gewoon door — een timer die opnieuw begint zodra je wegkijkt is in de gym
  niets waard. Het alarm hangt om dezelfde reden aan de timer zelf en niet aan het scherm.


## Een training achteraf alsnog afvinken

Dit kon niet, en dat was een dichtgemetselde deur. Bij een overgeslagen sessie bood de
planner alleen "ongedaan maken", en die zet hem terug op `gepland` — waarna
`refreshCompletions()` hem meteen weer op `overgeslagen` zette, want de dag was voorbij
en er stond niets gelogd. Je kwam er dus nooit uit.

Er is nu een knop **"Toch gedaan"** bij elke overgeslagen sessie, die de status direct op
`gedaan` zet. Dat blijft staan: de automaat kijkt alleen naar sessies die nog openstaan.

Daarnaast kent de tabel nu `auto_skipped`. Dat onderscheid — heeft de automaat dit
weggezet, of koos de sporter er zelf voor — ontbrak, en daardoor bleef een tweede geval
onopgelost: rijd je maandag maar synchroniseer je pas woensdag, dan stond die rit al als
gemist weggezet en kon geen enkele import dat nog rechtzetten. De controleronde kijkt nu
ook naar automatisch overgeslagen sessies en vinkt ze alsnog af zodra het bewijs
binnenkomt.

De bestaande garantie blijft overeind: een overslaan dat de sporter zelf koos wordt nooit
overruled, ook niet als er die dag tóch een rit gelogd wordt. Elke handmatige
statuswijziging zet `auto_skipped` op 0 — een beslissing is iets anders dan een gebrek aan
gegevens. En een nog openstaande sessie claimt een gelogde rit vóór een sessie die al was
weggezet, zodat de rit van vandaag niet bij een gemiste training van vorige week belandt.


## Tempo voor hardlopen

Fietsen had FTP, en daarmee vermogenszones en een nauwkeurige TSS. Hardlopen had niets:
het `pace`-veld werd wel opgeslagen maar nergens gebruikt, en elke hardloopsessie viel
terug op de hartslagschatting — terwijl tempo voor een hardloper is wat vermogen voor een
wielrenner is.

Vul in **Voortgang → Zones en FTP** je drempeltempo in (het tempo dat je ongeveer een
uur volhoudt, in min:sec per km; je 10 km-wedstrijdtempo zit er dicht bij). Daarmee:

- krijg je **tempozones** rond dat drempeltempo, met dezelfde indeling als de
  vermogenszones. Let op de omkering: sneller is een *lager* aantal seconden per
  kilometer, dus de grenzen staan gespiegeld;
- wordt de belasting van een hardloopsessie op **tempo** berekend in plaats van op
  hartslag. Een uur op drempeltempo levert per definitie 100 TSS, net als een uur op FTP —
  dezelfde schaal, dus CTL/ATL/TSB blijven onderling vergelijkbaar.

De volgorde van betrouwbaarheid is nu: gemeten vermogen, dan gelopen tempo, dan de
hartslagschatting. Vul je geen drempeltempo in, dan verandert er niets.

Bewust géén hoogtecorrectie op het tempo (Normalized Graded Pace). Dat vraagt om gegevens
per meetpunt die niet elke sessie heeft, en een verzonnen correctie is erger dan een
eerlijk getal met een bekende beperking — dezelfde afweging als bij de sessievergelijking.

## Invoer wordt gecontroleerd

`lib/validate.js` staat voor de schrijfroutes. Modeluitvoer werd al als onbetrouwbaar
behandeld (`normalizeProposal`), maar wat de client stuurde ging rechtstreeks de database
in: een CSV-kolom in de verkeerde eenheid of een halve rij uit een mislukte GPX-parse gaf
een 500 met een ruwe SQL-melding, of een rij die nergens op sloeg.

Geweigerd wordt alleen wat aantoonbaar fout is — een ontbrekend id, een datum die geen
datum is, een getal buiten elk menselijk bereik — met een melding die zegt wát er mis is,
en met 400 in plaats van 500. Ontbrekende velden blijven toegestaan: niet elke rit heeft
vermogen. Een bulkimport wordt vóór de transactie in zijn geheel gecontroleerd, zodat één
slechte rij halverwege niet de helft geïmporteerd achterlaat, en is begrensd op 5000
sessies per aanroep.

## Nachthartslag tegenover rusthartslag

Dit zijn twee verschillende metingen, en ze door elkaar halen was de bron van
een hoop verwarring.

**Rusthartslag** is wat Garmin onder `restingHeartRate` teruggeeft, en dat is
een *dagwaarde*: de laagste aanhoudende hartslag over het hele etmaal. Kijk je
er 's ochtends naar, dan gaat hij over je nacht. Lig je 's middags een uur stil
op de bank met een lagere hartslag, dan is het 's avonds dát getal geworden.
Zelfde veld, zelfde dag, ander antwoord — en dus een herstelsignaal dat beweegt
om redenen die niets met herstel te maken hebben.

**Nachthartslag** is het gemiddelde over het slaapvenster. Dat getal ligt vast
zodra je wakker bent. Het wordt berekend uit de hartslagreeks die bij de
slaapgegevens zit (`sleepHeartRate`); ontbreekt die, dan uit de dagreeks maar
alleen het stuk dat binnen het slaapvenster valt. Minder dan twintig metingen
levert niets op: een halve nacht is geen nacht.

Het gemiddelde en niet het laagste punt, omdat een minimum een extreme waarde
is die van nacht tot nacht springt. Gevolg: de nachthartslag ligt structureel
een paar slagen **hoger** dan Garmin's rusthartslag. Dat is geen fout, het meet
iets anders — daarom staan ze in de app naast elkaar en worden ze nooit door
elkaar gemiddeld.

### De basislijn

De hartslagzones (Karvonen, op basis van je hartslagreserve) draaien op het
getal in je profiel. Dat tikte je één keer in, waarna het nooit meer veranderde
terwijl er elke nacht een meting bijkwam. Daar wordt nu een basislijn naast
gezet:

- **De nachtwaarde gaat voor.** Alleen als er te weinig nachten zijn valt hij
  terug op de dagwaarde, en dan staat erbij dat het de dagwaarde is.
- **Mediaan**, geen gemiddelde: één nacht met griep of een biertje mag het
  getal niet meetrekken.
- **28 dagen**, minimaal 7 metingen. Daaronder is het een losse meting en geen
  patroon, en dan liever niets beweren.
- **Vandaag telt niet mee.** Zolang de dag loopt kan de dagwaarde nog zakken,
  en een basislijn die 's avonds anders is dan 's ochtends is geen basislijn.

De basislijn staat op het tabblad **Schema** naast het ingetikte getal, met een
knop om hem over te nemen. Nooit automatisch: je zones verschuiven ermee, en
dat is een verandering die je zelf hoort te accepteren. Wijken de twee meer dan
zo'n vijf slagen af, dan benoemt de coach dat ook — rekenen met zones die niet
kloppen is vervelender dan welk trainingsadvies dan ook.

Let op bij het lezen: beide liggen lager dan een rusthartslag die je 's
ochtends zittend meet, waar Karvonen mee gevalideerd is. Voor het volgen van je
eigen trend maakt dat niet uit (het is steeds dezelfde meting), maar plak er
geen normaalwaarden uit de literatuur op.

## Wat de coach te lezen krijgt

Elke consultatie is één modelaanroep met de hele context erin. Hoe groot die
context is bepaalt wat hij kost en hoeveel ruis er tussen de signalen zit, dus
hij is gemeten in plaats van geschat:

| | tokens |
|---|---|
| systeemprompt | ~4.700 |
| payload | ~1.500 |

De payload was ~47.000. Daarvan was 97% het seconde-voor-seconde verloop van
acht ritten, meegestuurd zodat het model twee dingen kon aflezen: zat er
structuur in de inspanning, en liep de hartslag op bij gelijkblijvend
vermogen.

Allebei zijn het sommen, geen patroonherkenning. `summarizeSessionProfile()`
rekent ze uit en stuurt de uitkomst mee — variabiliteit, de twee helften van
de sessie met het verschil ertussen, en het hoogteverschil zodat terrein de
drift kan verklaren. Dezelfde redenering als bij de TSS: liever meegeven dan
laten schatten.

### Beide providers dwingen het antwoordformaat af

De app praat met Gemini of met Anthropic, te kiezen met `LLM_PROVIDER`. Bij
Gemini dwingt `responseSchema` het JSON-contract server-side af. Bij Anthropic
gebeurt dat met een tool waarvan het gebruik is vastgezet (`tool_choice`), wat
op hetzelfde neerkomt: het model kan niets anders dan dat schema invullen.

Er is één contract, `COACH_RESPONSE_SCHEMA`, in Gemini's dialect.
`naarJsonSchema()` vertaalt het naar wat Anthropic verwacht — hoofdletters naar
kleine letters, en `nullable` naar een unie met `null`. Twee handgeschreven
kopieën van hetzelfde contract is precies hoe ze uit elkaar gaan lopen.

Zonder die tool viel een antwoord dat niet parste terug op ruwe tekst, en dan
verdwijnen de cardio- en krachtvoorstellen uit de planner zonder dat zichtbaar
is waarom.

## Slaapfasen en ademhaling

Een band die ze meet (zoals de Garmin CIRQA) levert meer dan slaapduur alleen.
Zeven uur die vooral licht waren is iets anders dan zeven uur met twee uur
diepe slaap, dus de fasen worden apart bewaard in plaats van opgeteld te
verdwijnen in één getal.

| Veld | Waar het vandaan komt |
|---|---|
| `deep_sleep_min`, `rem_sleep_min`, `light_sleep_min`, `awake_min` | `dailySleepDTO` uit `get_sleep_data` |
| `respiration_avg` | `averageRespirationValue`, met `get_respiration_data` als terugval |

De **ademhaling in rust** is het signaal dat als eerste oploopt bij
vermoeidheid en bij een opkomende infectie, vaak nog voordat de hartslag
reageert. Net als de nachthartslag wordt hij over het slaapvenster gemeten, dus
van nacht tot nacht vergelijkbaar.

De coach krijgt ze mee met de instructie ze tegen de eigen basislijn te leggen
en niet tegen vuistregels: hoeveel diepe slaap iemand maakt verschilt sterk per
persoon en neemt af met de leeftijd. Een daling van diepe slaap of REM samen
met een verhoogde nachthartslag is reden om een zware sessie uit te stellen; een
stijging van de ademhaling met meer dan ongeveer twee per minuut boven de
basislijn is het benoemen waard.

De nachthartslag komt nu bij voorkeur uit Garmin's eigen `avgHeartRate` over het
slaapvenster. Dat is dezelfde grootheid die de app zelf uit de hartslagreeks
berekent, maar dan volgens Garmin's definitie van het venster; de eigen
berekening blijft de terugval voor apparaten die hem niet meeleveren.

Ontbreken deze velden, dan meet het apparaat ze niet. Ze blijven dan leeg, de
kolommen verschijnen niet in de interface en de coach doet er geen uitspraken
over.

### Bewust niet overgenomen

- **Training Readiness en VO2max.** Garmin's eigen conclusies uit dezelfde ruwe
  data. Die naast de CTL/ATL van de app zetten levert twee stemmen die elkaar
  tegenspreken zonder dat je kunt zien welke klopt.
- **SpO2.** Buiten hoogtestage of apneuscreening zegt het voor training weinig,
  en het kost batterij om 's nachts te meten.
- **HRV-status.** De app rekent zijn eigen basislijn over 28 dagen; Garmin's
  status is dezelfde meting met een ander label eromheen. De kale waarde per
  nacht wordt wél gelezen.

### Bij een nieuw apparaat

Verwacht een sprongetje in je basislijnen: een andere sensor meet anders. De
basislijn loopt over 28 dagen, dus dat trekt vanzelf bij, maar de eerste weken
kan de coach een verandering zien die van het horloge komt en niet van jou.

Afgeleide waarden hebben bovendien tijd nodig. HRV-status en de
huidtemperatuur-afwijking berekent Garmin pas na een paar weken nachten; tot
die tijd komen ze leeg terug, ook al meet het apparaat ze wel.

## Welke fiets, en waar je reed

Twee losse vragen, en dat onderscheid is het punt.

**De fiets** bepaalt wat een watt oplevert. Een mountainbike is bij hetzelfde
vermogen ook op asfalt trager dan een racefiets: dikke banden, rechtopstaande
houding, meer gewicht. Dat verschil hangt niet aan het parcours.

**De ondergrond** bepaalt iets anders: remmen en weer op gang komen, techniek,
een vermogen dat alle kanten op schiet. Dezelfde mountainbike is in het bos
weer trager dan op de weg.

Die twee zaten eerst in één veld, waarbij `mtb` stilzwijgend ook "in het bos"
betekende. Voor wie zijn mountainbike 's winters op de weg gebruikt klopt dat
niet, en dan vergelijkt de app opnieuw dingen die niet bij elkaar horen.

| As | Waarden | Bron |
|---|---|---|
| **Fiets** (`sub_type`) | `racefiets`, `gravel`, `mtb`, `ebike`, `indoor` | de fiets die je in Strava aan de rit hangt |
| **Ondergrond** (`surface`) | `asfalt`, `onverhard`, `gemengd`, `baan`, `binnen` | zelf, per sessie |

Bij hardlopen vervalt de fiets — welke schoen je aanhad verandert je tempo niet
zoals een andere fiets je snelheid verandert. Daar is de ondergrond de enige as
die ertoe doet, met `baan` erbij.

### Wat het doet

- **Vergelijkingen** rangschikken op hoe goed twee sessies te vergelijken zijn:
  dezelfde fiets weegt zwaarder dan dezelfde ondergrond, want het materiaal
  verklaart altijd iets en de ondergrond alleen als je er echt het bos mee in
  bent geweest. Pas als fiets én ondergrond gelijk zijn telt een sessie mee in
  het snelheidsgemiddelde.
- **De coach** krijgt beide velden met de instructie ze niet door elkaar te
  halen: uit een mountainbike volgt geen bosrit, en uit asfalt geen racefiets.
  Vermogen en TSS blijven over alles vergelijkbaar — die zijn gemeten.

In de praktijk, voor een winterse wegrit op de mountainbike:

```
2026-01-10  Mountainbike  Asfalt      21,8 km/u   [vergelijkbaar]
2026-07-12  Mountainbike  Onverhard   15,7 km/u   [zelfde fiets]
2026-05-10  Racefiets     Asfalt      26,5 km/u   [andere fiets]

snelheidsgemiddelde over 1 sessie: 21,8 km/u
```

### Waar het label vandaan komt

Dat hangt af van **hoe jij je Garmin-profielen gebruikt**, en dat is niet uit
de gegevens af te leiden. Het is dus een keuze, onder **Cardio loggen →
Strava-koppeling**:

**Stand "op de fiets waar ik op zit"** (standaard). Je kiest in Garmin
"Mountainbiken" omdat je op de mountainbike zit, ook als je de hele rit op
asfalt blijft. Dan levert het sporttype de fiets:

| Sporttype | Fiets | Ondergrond |
|---|---|---|
| `MountainBikeRide` | Mountainbike | — |
| `GravelRide` | Gravelfiets | — |
| `VirtualRide` | Indoor trainer | Binnen |
| `Ride` | uit de koppeling | — |

De ondergrond blijft leeg: uit "MountainBikeRide" volgt niet dat je in het bos
zat. Je wegritten en bosritten op dezelfde fiets lopen dus door elkaar.

**Stand "op waar ik rijd".** Je kiest in Garmin het profiel naar het parcours.
Dan levert het sporttype de ondergrond, en komt de fiets uit de koppeling met
je Strava-materiaal:

| Sporttype | Fiets | Ondergrond |
|---|---|---|
| `MountainBikeRide` | uit de koppeling | Onverhard |
| `GravelRide` | uit de koppeling | Gemengd |
| `Ride` | uit de koppeling | Asfalt |
| `VirtualRide` | uit de koppeling | Binnen |

Hiermee komen beide assen automatisch binnen, en worden je winterse wegritten
op de mountainbike gescheiden van je bosritten op diezelfde fiets. Voorwaarde
is wel dat de koppeling klopt: zonder dat weet de app niet welke fiets het was.

Het activiteitsprofiel dat je voor vertrek kiest reist via `sport`/`sub_sport`
in het FIT-bestand mee naar Strava, dus beide standen werken op data die er al
is. Je materiaal reist **niet** mee: Garmin stuurt zijn eigen gear niet door,
dus Strava hangt er zijn standaardfiets aan tenzij je het daar aanpast. Dat is
ook de reden dat in de eerste stand het sporttype vóór de koppeling gaat — een
standaardfiets mag een sporttype dat wél klopt niet overschrijven.

Een wijziging geldt vanaf de volgende synchronisatie; wat er al ligt verandert
niet vanzelf. Werk je historie bij met **Analysedata bijwerken** om het met
terugwerkende kracht toe te passen.

De naam van de fiets wordt níet uitgelezen om er een type uit te raden.
"Canyon Grail" is een gravelfiets en "Grail" staat in geen trefwoordenlijst;
zoiets afleiden levert een label op dat stellig oogt en fout is.

De **ondergrond** zet je zelf, per sessie in het detailscherm. Uit Strava is
alleen een virtuele rit met zekerheid `binnen`. Van `MountainBikeRide` afleiden
dat het door het bos ging is precies de gok die hier misging, dus de rest
blijft leeg tot je het zegt. Leeg is prima: onbekend hoort alleen bij onbekend.

Al geïmporteerde ritten dragen nog geen fiets, want die werd niet bewaard. De
analyseversie is opgehoogd, dus de knop **Analysedata bijwerken** in het
Strava-blok haalt hem alsnog op — in blokken van 25 vanwege Strava's limiet.

### Uitdrukkelijk geen belastingsfactor

Een MTB-rit zwaarder laten meetellen met een vermenigvuldiger zou een verzonnen
getal in de CTL/ATL-reeks schuiven. Meet je vermogen, dan is de TSS al juist;
meet je dat niet, dan blijft de hartslagschatting de eerlijkste maat die er is.
Het probleem was de vergelijking, niet de belasting.

## Trainingsbestanden voor de indoortrainer

Een geplande cardiotraining kan als bestand naar ROUVY (en Zwift, en de meeste
andere trainerapps), zodat je hem niet met de hand hoeft over te typen. Drie
formaten, alle drie door ROUVY gelezen:

| Formaat | Eenheid | Waarom |
|---|---|---|
| `.zwo` | fractie van FTP | standaard — houdt een interval één blok en neemt de aanwijzing van de coach mee als tekstcue |
| `.mrc` | procenten van FTP | platte tekst, voor apps die geen `.zwo` lezen |
| `.erg` | absolute watt | idem, maar in watt; vereist een ingevulde FTP |

Importeren in ROUVY: **Workouts → Add your own workout → Import from file**.

Het bestand wordt gemaakt uit een *blokkenstructuur*, niet uit de omschrijving.
Die structuur komt op twee manieren binnen:

1. **De coach levert hem mee.** Bij een sessie op de trainer (`indoor`) is dat
   verplicht; bij buitentrainingen alleen als de training een duidelijke
   structuur heeft.
2. **Je laat hem er één keer uit halen.** `POST /api/planned/:id/structuur`
   zet de omschrijving om in blokken en geeft die terug *zonder op te slaan*.
   De planner toont de blokken, en pas als je bevestigt (`PUT`) staan ze vast.

Die tussenstap is het hele punt. Een regex die "2x20 min op 95%" aankan doet
net alsof hij "een uurtje opbouwend met wat versnellingen" ook snapt, en een
bestand dat iets anders voorschrijft dan er in je planning staat merk je pas
halverwege het tweede interval. Geen structuur betekent geen bestand, en dat is
het eerlijke antwoord.

Blokken worden gecontroleerd zoals alle modeluitvoer: een blok zonder duur of
zonder doelintensiteit wordt weggelaten (niet aangevuld), en een onmogelijke
intensiteit wordt begrensd op 200% FTP.
