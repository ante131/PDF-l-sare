## Kör igång

- **Öppna direkt i webbläsaren (ingen nedladdning behövs):** https://cdn.jsdelivr.net/gh/ante131/PDF-l-sare@main/pdf-lasare-v1.6.23.html
- **Ladda ner senaste versionen som fil:** [pdf-lasare-v1.6.23.html på GitHub](https://github.com/ante131/PDF-l-sare/blob/main/pdf-lasare-v1.6.23.html) → klicka på nedladdningspilen (⬇) uppe till höger. Versionsmärkta filer finns också, t.ex. `pdf-lasare-v1.5.5.html`.

# PDF-läsare

En egen, lokal PDF-läsare och -redigerare som körs direkt i webbläsaren. Ingen fil skickas till någon server — allt bearbetas på din egen dator.

## Kom igång

**En enda fil:** ladda ner [`pdf-lasare.html`](pdf-lasare.html) (se "Download"-knappen på filens GitHub-sida) och dubbelklicka på den — klart. Alla bibliotek är inbakade i filen, även pdf.js-workern, så den fungerar direkt via `file://` utan några externa filer.

**Eller hela repo:t:** dubbelklicka på `index.html` — fungerar direkt från fil (`file://`), ingen webbserver behövs. Vill du ändå köra en lokal server går det också:

```bash
python3 -m http.server
```

Single-filen `pdf-lasare.html` är genererad — kör `node tools/build-single.mjs` efter ändringar för att bygga om den.

Biblioteken (`pdf.js` och `pdf-lib`) ligger lokalt i `vendor/`, så appen fungerar även utan internetanslutning. Appen använder klassiska script (UMD) just för att dubbelklick ska fungera — ES-moduler blockeras av webbläsaren på `file://`.

## Versionering / cache
Appen är versionerad (`1.0.0`). Alla tillgångar i `index.html` laddas med `?v=1.0.0` så webbläsaren inte råkar cacha gamla filer. **Vid varje ändring:** bumpa `APP_VERSION` i `app.js`, `<title>` i `index.html` och `?v=`-parametrarna i `index.html` till nästa version (t.ex. `1.1.0`).

## Funktioner

### Läsa
- Öppna via knapp eller dra-och-släpp
- Zoom (50–200 %, anpassa bredd/sida, +/−)
- Sidnavigering (piltangenter, PageUp/PageDown, sidfält med miniatyrer)
- Heltextsökning med träffmarkering (Ctrl+F, Enter/Shift+Enter mellan träffar)
- Rotera sidor 90° i taget
- Mörkt/ljust läge (sparas mellan besök)
- Utskrift (Ctrl+P) och tangentbordsgenvägar

### Redigera (sparas som en ny PDF)
- **Highlight** / **Understryk** – markera text i dokumentet
- **Ändra text** – markera befintlig text och skriv ersättningstext; matchar automatiskt originalets storlek/teckensnitt och blir svart (gamla texten täcks över, både i vyn och i exporterad PDF)
- **Svartmarkera** – dra en ruta så täcks den med vitt och du skriver ny text ovanpå; fungerar även på **inskannade/bild-PDF:er** där text inte går att markera
- **Text** – klicka på sidan och skriv egen text; välj **storlek** och **teckensnitt** (Helvetica/Times/Courier) i verktygsraden. Med verktyget Markera kan du sedan **dra texten** för att flytta den, dra i rutan nere till höger för att **ändra storlek**, ändra storlek/teckensnitt/färg i verktygsraden och **dubbelklicka** texten för att **redigera innehållet**
- **Anteckning** – lämna en kommentar på sidan
- **Rektangel** / **Linje** – dra för att rita (kryssa i "Fylld" bredvid för ifylld rektangel)
- **Form** – dropdown med cirkel, ellips, pil, triangel, stjärna, bock ✓ och kryss ✗
- Färgväljare för alla markeringar
- **Radera** – klicka på en ändring för att ta bort den; **Ångra** (Ctrl+Z) eller **Rensa alla**
- **Exportera PDF** (Ctrl+S) – laddar ner `filnamn-redigerad.pdf` med alla ändringar inbakade (markeringar, text, anteckningar, former **och sidrotation**)

> Obs: PDF saknar struktur för att redigera befintlig text "på plats", därför läggs ändringar till som överlagring/annoteringar i den exporterade filen.

## Teknik

- [PDF.js](https://mozilla.github.io/pdf.js/) (v3.11.174, UMD) – rendering, textlager, sökning (`vendor/pdf.js`, `vendor/pdf.worker.js`)
- [pdf-lib](https://pdf-lib.js.org/) (v1.17.1, UMD) – skapa och exportera redigerade PDF:er (`vendor/pdf-lib.min.js`)
- [JSZip](https://stuk.github.io/jszip/) (v3.10.2, UMD) – skapa/läsa .docx-filer för PDF↔Word (`vendor/jszip.min.js`)
- Ingen build-step, ingen backend — ren HTML/CSS/JS

## Filstruktur

```
index.html   – sidstruktur och verktygsfält (laddar klassiska script)
styles.css   – tema (mörkt/ljust) och layout
app.js       – all applikationslogik (läsning, sökning, redigering, export)
vendor/      – pdf.js och pdf-lib (lokala UMD-kopior + fonter/cmaps)
```
