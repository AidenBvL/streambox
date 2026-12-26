# StreamBox

IPTV-app voor **Samsung (Tizen)** en **Android TV** (bijv. Sony Bravia), met dezelfde schermen op beide.

- Live TV, **TV-gids (EPG)**, Films, Series, zoeken in alle categorieën of alleen in de geopende categorie
- Kijkgeschiedenis, verder kijken, gezien-vinkjes, favorieten
- Speler met vorige/volgende aflevering, ondertiteling (taal, vertraging, opmaak), audiospoor, beeldverhouding, slaaptimer
- Tijdelijke ondertitels van internet bij films en series (de titel gaat dan naar de openbare diensten van Stremio); ze verdwijnen zodra je stopt met kijken
- Ondertitels zonder taal: de tv leest bij .mkv vooraf een paar regels van elk spoor en herkent de taal aan de tekst
- iPhone: eigen afstandsbediening voor de Chromecast, met volume
- Xtream Codes of M3U (met XMLTV-gids via `url-tvg`)

## Mappen

| Map | Wat |
|---|---|
| `tizen/` | De app zelf (HTML/CSS/JS) + `config.xml` voor Samsung |
| `android/` | Android TV-schil (Kotlin + ExoPlayer). Neemt de schermen uit `tizen/` over bij het bouwen |
| `.github/workflows/` | Bouwt automatisch `StreamBox.apk` én `StreamBox.wgt` |

## Android-app laten bouwen door GitHub (gratis, niets installeren)

1. Maak een account op github.com en klik op **New repository** (naam bijv. `streambox`, mag **Private**).
2. Klik op **uploading an existing file** en sleep de mappen `tizen` en `android` en dit `README.md` erin. Klik op **Commit changes**.
3. De map `.github` wordt op een Mac vaak niet meegesleept (hij is verborgen). Maak hem daarom zelf:
   **Add file → Create new file**, typ als naam `.github/workflows/android.yml`, plak de inhoud van dat bestand en klik op **Commit changes**.
4. Ga naar het tabblad **Actions**. De build start vanzelf (of klik op *Android TV APK bouwen → Run workflow*). Na ±5 minuten is hij groen.
5. Klik op de build en download onderaan bij **Artifacts**: `StreamBox-apk` (en `StreamBox-wgt` voor Samsung). Het zijn zip-bestanden: pak ze uit.

## Installeren op de Sony Bravia (via USB)

1. Zet `StreamBox.apk` op een USB-stick en steek die in de tv.
2. Installeer een bestandsbeheerder uit de Play Store op de tv, bijvoorbeeld **File Commander** of **X-plore**.
3. Sta installeren toe: **Instellingen → Apparaatvoorkeuren → Beveiliging en beperkingen → Onbekende bronnen** → zet de bestandsbeheerder **aan**.
4. Open de bestandsbeheerder, ga naar de USB-stick, kies `StreamBox.apk` → **Installeren**.
5. StreamBox staat daarna bij je apps. Een nieuwe versie kun je gewoon over de oude heen installeren.

## Bediening

| Knop | Actie |
|---|---|
| Pijltjes / OK | navigeren / openen |
| OK ingedrukt houden | optiemenu (favoriet, vanaf begin, gezien markeren) |
| Terug | terug / verbergen / stoppen |
| Play/Pauze | pauze |
| CH+ / CH− | zappen (live) of pagina omhoog/omlaag |

## Samsung

Zie de eerdere uitleg: `StreamBox.wgt` installeren met **Apps2Samsung** (eigen .wgt).
