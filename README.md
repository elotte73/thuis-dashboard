# Thuis Dashboard

Eigen dashboard voor de Homey Pro. Draait als container op de Synology NAS en praat lokaal met Homey. Er is geen cloud en geen abonnement voor nodig.

**Versie 2** bevat:
- **Overzicht:** energie nu (net, zon, batterij, huis, vandaag), de thermostaat met plus en min, lampen per ruimte (ook per lamp) en screens per ruimte. Plus snelknoppen: alle lampen aan of uit, screens open of dicht.
- **Energie:** zes kerncijfers, een grafiek van verbruik en zon per uur, de thuisbatterij, de zonnepanelen en de meterstanden.
- **Muziek:** je Sonos-speakers via Homey. Je ziet wat er speelt (met albumhoes), kunt afspelen, pauzeren, overslaan, shuffle en herhalen gebruiken, het volume per speaker regelen en speakers samenvoegen ("Overal tegelijk") of losmaken. Onder "Kies wat er speelt" staan je Sonos-favorieten en Sonos-afspeellijsten; één tik speelt ze af op de gekozen speaker of groep. Op het Overzicht zie je wat er nu speelt.
- **Licht/donker**, onthouden op de NAS.
- Werkt op een tablet, telefoon en pc. Op de telefoon kun je hem op je beginscherm zetten als app.

**Spotify en radio:** voeg in de Sonos-app een Spotify-playlist, album of radiozender toe aan je **Sonos-favorieten**. Daarna verschijnt hij in het dashboard (druk op Vernieuwen).

Camera's, agenda en de bewerkmodus volgen in versie 3.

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
1. Maak met File Station de map `/docker/thuis-dashboard` aan, met daarin een lege map `data`.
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
| Licht/donker wordt na een herstart vergeten | De map `data` is niet schrijfbaar. Geef die map in File Station lees- en schrijfrechten. |
| Geen grafiek per uur | De sleutel mist **Logs weergeven**. Maak een nieuwe sleutel met dat recht. |
| Bij Muziek staat "Homey weigert dit" | De sleutel mist **Flows weergeven** en **Flows starten**. Maak een nieuwe sleutel met die rechten erbij en zet hem in het project. |
| Geen favorieten bij Muziek | Voeg in de Sonos-app favorieten toe en druk op **Vernieuwen**. |

---

## Voor ontwikkelen
```bash
npm install
npm run dev     # draait met nep-gegevens op http://localhost:8080
```
Met `HOMEY_ADDRESS` en `HOMEY_TOKEN` als omgevingsvariabelen en `npm start` praat hij met de echte Homey.
