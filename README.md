# PDF-läsare

En egen, lokal PDF-läsare och -redigerare som körs direkt i webbläsaren. Ingen fil skickas till någon server — allt bearbetas på din egen dator.

## Kom igång

Öppna `index.html` i en modern webbläsare (t.ex. dubbelklicka på filen, eller kör en lokal webbserver):

```bash
npx serve .
# eller
python3 -m http.server
```

Biblioteken (`pdf.js` och `pdf-lib`) ligger lokalt i `vendor/`, så appen fungerar även utan internetanslutning. En webbserver behövs eftersom appen använder ES-moduler.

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
- **Text** – klicka på sidan och skriv egen text
- **Anteckning** – lämna en kommentar på sidan
- **Rektangel** / **Linje** – dra för att rita former
- Färgväljare för alla markeringar
- **Radera** – klicka på en markering för att ta bort den, eller Ctrl+Z för att ångra
- **Exportera PDF** (Ctrl+S) – laddar ner `filnamn-redigerad.pdf` med alla ändringar inbakade

> Obs: PDF saknar struktur för att redigera befintlig text "på plats", därför läggs ändringar till som överlagring/annoteringar i den exporterade filen.

## Teknik

- [PDF.js](https://mozilla.github.io/pdf.js/) (v4.2.67) – rendering, textlager, sökning (`vendor/pdf.mjs`, `vendor/pdf.worker.mjs`)
- [pdf-lib](https://pdf-lib.js.org/) (v1.17.1) – skapa och exportera redigerade PDF:er (`vendor/pdf-lib.esm.min.js`)
- Ingen build-step, ingen backend — ren HTML/CSS/JS

## Filstruktur

```
index.html   – sidstruktur och verktygsfält
styles.css   – tema (mörkt/ljust) och layout
app.js       – all applikationslogik (läsning, sökning, redigering, export)
vendor/      – pdf.js och pdf-lib (lokala kopior)
```
