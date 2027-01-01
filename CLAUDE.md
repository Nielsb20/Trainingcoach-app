# Trainingscoach

Eigen trainingsapp van Niels met AI-coach. Draait als Docker-container op poort 3001.

## Let op: deze repo is openbaar

Zet nooit persoonlijke cijfers of gegevens (FTP, hartslag, gewicht, slaap, routes, notities) in code, tests, commits, PR's of issues. Nooit sleutels of wachtwoorden.

## Mappen

- `trainingscoach-server/`: Node, Express, SQLite. `src/routes/` (API), `src/lib/` (logica en AI-coach), `src/db/`.
- `trainingscoach-frontend/`: React (Vite), schermen in `src/components/`. Bouwt naar `trainingscoach-server/public/`.
- `README.md` is lang en deels oud (noemt nog een Raspberry Pi): zoek de juiste kop.

## Rekenkern

- Wijzig alleen `trainingscoach-server/src/lib/calculations.js`.
- `trainingscoach-frontend/src/lib/calculations.js` wordt daaruit gemaakt: nooit met de hand aanpassen, wel `npm run sync:calc` (in de frontendmap) en meecommitten.

## Testen

GitHub test hier niets automatisch, dus test zelf vóór elke PR.

- Server: `cd trainingscoach-server && npm test`. Tijdens het werk alleen het geraakte bestand: `node src/<map>/<naam>.test.js`.
- Frontend: `cd trainingscoach-frontend && npm test && npm run build`.

## Live zetten

- Na de merge doet Niels in Komodo bij de stack van deze app: Pull, dan Redeploy.
- De gegevens staan in `trainingscoach-server/data` op de server. Niet aanraken zonder akkoord van Niels.

## Zuinig werken

- Lees alleen wat over de vraag gaat: eerst zoeken met grep, dan alleen dat stuk lezen.
- Antwoord kort, in eenvoudig Nederlands, zonder inleiding of afsluiting. Leg wel in één regel uit wat Niels zelf moet doen.
- Toon alleen gewijzigde regels, geen hele bestanden, tenzij Niels erom vraagt.
- Geen subagents, tenzij Niels erom vraagt.
- Bundel samenhangende wijzigingen in één PR. Niels merget, Claude nooit. Geen history-bestanden.
- Meer dan 10 berichten of 3 PR's in één thread? Eindig met: "Tip: deze thread wordt lang. Zeg 'samenvatten' om in 5 bullets door te gaan in een nieuwe thread."
