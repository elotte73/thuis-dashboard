# Thuis Dashboard

Eigen dashboard voor de Homey Pro. Draait als container op de Synology NAS en praat lokaal met Homey. Er is geen cloud en geen abonnement voor nodig.

**Versie 3.0** bevat:
- **Overzicht:** energie nu (net, zon, batterij, huis, vandaag), de thermostaat met plus en min, lampen per ruimte (ook per lamp) en screens per ruimte. Plus snelknoppen: alle lampen aan of uit, screens open of dicht.
- **Energie:** zes kerncijfers, een grafiek van verbruik en zon per uur, de thuisbatterij, de zonnepanelen en de meterstanden.
- **Muziek:** je Sonos-speakers. Het dashboard praat rechtstreeks met de speakers op je netwerk voor wat er speelt (actueel, met albumhoes) en via Homey voor de bediening. Je ziet wat er speelt, kunt afspelen, pauzeren, overslaan, shuffle en herhalen gebruiken, het volume per speaker regelen en per speaker kiezen of hij meespeelt met de gekozen speaker (**+ Meespelen** / **✓ Speelt mee** / **Los**). Onder "Kies wat er speelt" staan je Sonos-favorieten en Sonos-afspeellijsten. Een favoriet met een Spotify-playlist of -album erachter open je met één tik om alle nummers te zien (Spotify moet gekoppeld zijn); radiozenders spelen meteen af. Op het Overzicht zie je wat er nu speelt.
- **Gezin:** een gezinsplanner voor Erik, Pauline en Joost.
  - Eén agenda met de Google-agenda's van iedereen (lezen en schrijven) en de afvalkalender, met een kleur per persoon en een filter per persoon.
  - Taken met punten. Taken van Joost wachten op goedkeuring van een ouder voordat de punten erbij komen.
  - Ochtend- en avondroutines met stappen en een bonus als alles af is.
  - Spaardoelen, weekmenu, lijsten (boodschappen, verlanglijst, inpaklijst of eigen lijsten) en briefjes.
  - Een eigen pagina per persoon (dag- of weekweergave), en voor Joost een pagina in game-stijl met missies, XP, levels, een reeks en achievements.
  - **+ Nieuw** voor afspraken, taken, routines, spaardoelen en lijsten, en **Instellingen** (tandwiel) voor agenda's, punten, taken, profielkleuren en de pincode.
- **Licht/donker**, onthouden op de NAS.
- Werkt op een tablet, telefoon en pc. Op de telefoon kun je hem op je beginscherm zetten als app.

- **Spotify:** zoeken naar nummers, artiesten, albums en playlists, door je eigen playlists en opgeslagen nummers bladeren, en alles met één tik afspelen op de gekozen Sonos-speaker of groep.

**Radio en snelkoppelingen:** zet een radiozender of vaste playlist bij je **Sonos-favorieten** in de Sonos-app. Hij staat dan onder Favorieten (druk op Vernieuwen).

Recepten (Leuke Recepten), camera's en de bewerkmodus volgen later.

---

## Installeren op de Synology

### 1. Een API-sleutel voor het dashboard maken
Maak een **aparte** sleutel. Gebruik dus niet die van de MCP-server, dan kun je ze los van elkaar intrekken.

my.homey.app → **Homey Pro van Erik** → Instellingen → **API-sleutels** → Nieuwe API-sleutel. Geef hem de naam "Dashboard NAS" en vink aan:
- Apparaten weergeven
- Apparaten besturen
- Zones weergeven
- Logs weergeven (voor de grafiek per uur)
- Flows weergeven en Flows starten (voor de Sonos-favorieten en het samenvoegen van speakers)

Kopieer de hele sleutel. Homey laat hem maar één keer zien.

### 2. Het image openbaar maken (eenmalig)
Na elke wijziging op GitHub bouwt GitHub automatisch een nieuw image (tabblad **Actions**). Zodat je NAS dat image zonder wachtwoord kan ophalen:

GitHub → je profiel → **Packages** → `thuis-dashboard` → **Package settings** → **Change visibility** → **Public**.

Je code blijft privé. Alleen het gebouwde image is openbaar, en daar staan geen sleutels of wachtwoorden in.

### 3. Het project maken in Container Manager
1. Maak met File Station de map `/docker/thuis-dashboard` aan. De opslag (instellingen, Spotify-koppeling) regelt Docker zelf in het volume `dashboard-data`.
2. Container Manager → **Project** → **Maken**.
   - Projectnaam: `thuis-dashboard`
   - Pad: `/docker/thuis-dashboard`
   - Bron: **docker-compose.yml maken**, en plak de inhoud van [`docker-compose.yml`](docker-compose.yml).
3. Vul in de YAML bij `HOMEY_TOKEN` de sleutel uit stap 1 in.
4. Klik op **Volgende** en dan **Gereed**. Het project start vanzelf.

Open daarna **http://192.168.1.5:8090**.

### 4. Bijwerken naar een nieuwe versie
Container Manager → Project → `thuis-dashboard` → **Actie** → **Bouwen**. Hij haalt het nieuwste image op en start opnieuw.

---

### 5. Spotify koppelen (eenmalig)
Volgens de regels van Spotify voor persoonlijke apps. Je hebt **Spotify Premium** nodig voor het account dat de app maakt.

1. Ga naar developer.spotify.com/dashboard, log in met **je eigen Premium-account** en kies **Create app**.
2. Vul een naam in (bijvoorbeeld "Thuis Dashboard") en een korte omschrijving.
3. Zet bij **Redirect URIs** precies: `http://127.0.0.1:8090/callback` en klik op **Add**.
4. Vink bij de API's **Web API** aan en sla op.
5. Open de app en kopieer de **Client ID**. De Client Secret heb je niet nodig; deel die met niemand.
6. Zet de Client ID in het project bij `SPOTIFY_CLIENT_ID` (Container Manager → Project → Stoppen → Bewerken → Opslaan → Actie → Bouwen).
7. In het dashboard: **Muziek → Kies wat er speelt → Spotify → Inloggen bij Spotify**. Na het inloggen opent een pagina die niet laadt. Kopieer het adres uit de adresbalk, plak het in het dashboard en klik **Koppelen**.

De koppeling wordt alleen op de NAS bewaard (in het volume `dashboard-data`, bestand `spotify.json`). **Ontkoppelen** onder de zoekresultaten verwijdert hem weer. Wil je dat iemand anders in huis ook inlogt, zet die persoon dan bij **User Management** van de Spotify-app (maximaal 5).

### 6. Google-agenda's en afvalkalender koppelen (eenmalig)
1. Maak in Google Cloud (console.cloud.google.com) een project, zet de **Google Calendar API** aan en maak een **serviceaccount** met een **JSON-sleutel**.
2. Deel elke agenda (Erik, Pauline, Erik en Pauline, Joost) vanuit het eigen account met het e-mailadres van het serviceaccount, met **Wijzigingen aanbrengen in afspraken**.
3. In het dashboard: **Gezin → tandwiel → Agenda's**. Kies het JSON-bestand, vul de agenda-ID's in (voor een hoofdagenda het Gmail-adres) en de iCal-link van de afvalkalender. Klik **Controleren** en **Opslaan**.
4. Agenda's zonder Google-account erachter (bijvoorbeeld de AZ-wedstrijden) voeg je toe bij **Extra agenda's** met hun iCal-link. Ze krijgen de kleur van de persoon bij wie ze horen.
5. Stel bij **Pincode** een pincode in, zodat alleen ouders instellingen, nieuwe items en goedkeuren kunnen doen.

De sleutel staat alleen in de opslag van de container op de NAS (`google-key.json`) en komt niet in de browser.

## Op de tablet en telefoon
- **Android-tablet aan de muur:** gebruik Fully Kiosk Browser met als startadres `http://192.168.1.5:8090`.
- **Telefoon:** open het adres in de browser en kies **Zet op beginscherm**.
- **Buitenshuis:** via Tailscale, net als de NAS zelf. Zet geen poort open op de UniFi Gateway: het dashboard heeft geen wachtwoord en kan je lampen en screens bedienen.

## Problemen oplossen
| Wat je ziet | Wat te doen |
|---|---|
| "Homey offline" | Klopt `HOMEY_ADDRESS` (`http://192.168.20.10`) en de sleutel? Kijk bij Container Manager → Container → `thuis-dashboard` → **Logboek**. |
| Een tegel kiest het verkeerde apparaat | Vul de optionele regels `P1_DEVICE`, `SOLAR_DEVICE`, `BATTERY_DEVICE` of `THERMOSTAT_DEVICE` in met de exacte naam uit Homey. |
| Lampen ontbreken bij Lampen | Zet in Homey bij het apparaat **Aangesloten** op **Lamp**. Alleen lampen worden meegenomen. |
| Licht/donker of de Spotify-koppeling is na een herstart weg | De opslag is niet schrijfbaar voor de container (`/healthz` toont `"dataWritable":false`). Gebruik een benoemd volume: zet in het project bij `volumes:` de regel `- dashboard-data:/data` (in plaats van `- ./data:/data`) en onderaan het bestand `volumes:` met daaronder `  dashboard-data:`. Zie `docker-compose.yml`. |
| Geen grafiek per uur | De sleutel mist **Logs weergeven**. Maak een nieuwe sleutel met dat recht. |
| Bij Muziek staat "Homey weigert dit" | De sleutel mist **Flows weergeven** en **Flows starten**. Maak een nieuwe sleutel met die rechten erbij en zet hem in het project. |
| Geen favorieten bij Muziek | Voeg in de Sonos-app favorieten toe en druk op **Vernieuwen**. |
| "Het dashboard bereikt de Sonos-speakers niet" | De NAS moet de speakers op poort 1400 kunnen bereiken. Staan ze op een ander netwerk dan 192.168.1.x, vul dan `SONOS_SUBNETS` in (bijvoorbeeld `192.168.30.0/24`). Kijk in het logboek bij `[sonos]`. |
| Spotify: "Spotify weigert dit" | De eigenaar van de Spotify-app heeft geen Premium, of je logt in met een account dat niet bij User Management staat. |
| Spotify-muziek start niet op de Sonos | Controleer of Spotify gekoppeld is in de Sonos-app en of daar hetzelfde account aan hangt. |

---

## Voor ontwikkelen
```bash
npm install
npm run dev     # draait met nep-gegevens op http://localhost:8080
```
Met `HOMEY_ADDRESS` en `HOMEY_TOKEN` als omgevingsvariabelen en `npm start` praat hij met de echte Homey.


## Zonneplan (v3.7)

Energie → Energiekosten → **Zonneplan koppelen**: vul het e-mailadres van je Zonneplan-account in en daarna de code die Zonneplan mailt. De login (token) staat alleen in `/data/zonneplan.json` op de NAS.

- Gebruikt dezelfde app-API als de Zonneplan-app en de Home Assistant-integratie (bibliotheek pyzonneplan). Geen officiële openbare API: als Zonneplan iets wijzigt kan het tijdelijk stoppen; het dashboard valt dan terug op de zelf ingevulde prijzen.
- Prijzen: elk uur, rond 13–17 uur vaker (prijzen voor morgen). Een prijs telt alleen als er een prijspunt is dat *nu* bevat en de gegevens niet ouder zijn dan 75 minuten (`reliable` in `/api/zonneplan`). Alleen daarop sturen.
- Kosten: afgerekende dagen rechtstreeks van Zonneplan (lopen ~1 dag achter), daarna live uit de P1-meter × Zonneplan-uurprijs. Uren met een onmogelijke meterwaarde worden overgeslagen.
- Controle: `/api/zonneplan/debug` toont status, aantal verzoeken in 24 uur en wat er binnenkomt.

## Social Schools (v3.15)

Tegel **School** op het Gezin-tabblad met de berichten van school.

- Social Schools heeft geen openbare API. Het dashboard logt in zoals de website (login.socialschools.eu, OpenID Connect met PKCE) en leest daarna de berichten bij api.socialschools.eu. Alleen lezen.
- Inloggen in de tegel met **e-mailadres en wachtwoord** van Social Schools (Google/Microsoft/Apple-login werkt niet). Gegevens en sessie staan alleen in `/data/socialschools.json` (rechten 600), nooit in git. Met een pincode op Gezin is die nodig om te koppelen of te ontkoppelen.
- Elke 15 minuten nieuwe berichten. Verlopen sleutels worden eerst stil vernieuwd met de inlogsessie, anders opnieuw inloggen.
- De **agenda** van school komt via de knop *Abonneren* in de Social Schools-agenda (webcal-link) bij Gezin → tandwiel → Extra agenda's.
- Testen zonder Social Schools: `SS_LOGIN` en `SS_API` naar een nagebootste server laten wijzen; `SCHOOL=0` zet het automatisch ophalen uit.

## Startbeeld van het huis (v3.20)

Op Overzicht staat het huis als foto (`public/img/huis-dag.jpg` en `huis-nacht.jpg`, 1344 x 756). Het nachtbeeld komt geleidelijk op als de zon onder gaat (berekend uit de zonnestand, geen internet nodig).

- Ramen branden van binnenuit als er in de kamer erachter een lamp aan staat: per raam schemert `huis-nacht-licht.jpg` (nachtbeeld met alle ramen aan) door een zacht masker, met gloed op de gevel en een lichtplek op de grond. Homey-zones per raam staan in `HERO.windows` in `public/app.js`.
- Buitenlampen op de lange zijgevel en op de garage schijnen naar beneden als ze aan zijn. Ze worden herkend aan de naam van de lamp in Homey: "zijgevel"/"zijkant" en "buiten" + "garage" (zie `HERO.lamps`).
- Tik op het dak (zolder), een verdieping, de garage of de tuin voor de plattegrond met bediening.
- Live: opgewekte zonnestroom op het dak (tik voor Energie), verbruik van het huis, thuisbatterij, net en binnentemperatuur.
- Via "3D-model" in de kop wissel je naar het oude 3D-model; de keuze wordt per apparaat onthouden.

Plattegronden als foto: `public/img/plan-begane-grond.jpg` en `public/img/plan-eerste.webp` zijn fotorealistische bovenaanzichten van de begane grond en de 1e verdieping (Gemini, op een ondergrond uit het 3D-model). Positie en maat in meters staan in `PLAN_IMG` in `public/app.js`. 's Avonds wordt de verdieping donker en lichten kamers met een lamp aan warm op.

Nieuwe afbeeldingen? Vervang de twee jpg's met dezelfde afmetingen en hoek, anders kloppen de ramen en tikzones niet meer.

## Woning in 3D en plattegronden (v3.19)

- Op **Overzicht** staat de woning als 3D-miniatuur (three.js, lokaal meegeleverd): opengewerkt aan de rechterkant, warm licht, lampen die aan staan gloeien op. Slepen = draaien, knijpen/scrollen = zoomen.
- Tik op het huis of een verdieping voor de **plattegrond** (kelder, begane grond, 1e verdieping, zolder, garage, buiten). Apparaten staan in hun Homey-zone; tik om lampen en stekkers te schakelen, dimmen of de thermostaat te zetten.
- **Plek aanpassen**: apparaten naar de juiste plek slepen (bewaard in de instellingen).
- De vormen staan in `public/house-data.js` (opgemeten uit de plattegronden van de verkoopbrochure, in meters). Zones koppelen via de `zones`-lijst per kamer.
