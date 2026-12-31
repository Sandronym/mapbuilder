# MapBuilder — Architektur & Datenmodell

MapBuilder trennt strikt zwischen **semantischer Vektor-Repräsentation** (`MapDocument v1` im Hintergrund), **prozeduraler Stil-Darstellung** (`StyleSpec v1` im Vordergrund) und **nicht-destruktiven Nachbearbeitungs-Filtern** (`FilterState`).

```mermaid
flowchart LR
  subgraph Input["1. Eingabe"]
    I1["Bild / Handzeichnung\nMaps-Screenshot / Atlas-Foto"]
    I2["SVG / GeoJSON"]
    I3["Interaktive Weltkarte\n(OSM / Overpass)"]
    I4["Text-to-Map\n(Lokal & KI)"]
    I5["Map-Painter & Vorlagen"]
  end

  subgraph IR["Kanonische Vektor-Schicht (MapDocument v1)"]
    P["Flächen (Polygons)\nLand, Seen, Wälder, Biome,\nGebirgszonen, Schnee"]
    L["Linien (Polylines)\nFlüsse, Kämme, Straßen,\nGrenzen, Textpfade"]
    PT["Punkte (Points)\nStädte, Burgen, Türme,\nGipfel, Schiffe, Ornamente"]
  end

  subgraph Render["3. Stil-Engine (StyleSpec v1)"]
    S1["Mittelerde Pergament & Tusche"]
    S2["Aquarell-Atlas"]
    S3["Blaupause & Vermessung"]
    S4["Gelernte Stile (Stil-Labor)"]
  end

  subgraph Finish["4. Filter & 5. Export"]
    F["Filter-Stack\n(Sepia, Vignette, Korn, Falzen)"]
    E["PNG / Layered SVG / JSON / GeoJSON"]
  end

  Input --> IR --> Render --> Finish
```

## 1. Zuordnung der Kartenelemente zu Vektor-Typen

| Kartenelement | Geometrie-Typ | Begründung |
|---|---|---|
| **Landmassen / Inseln / Kontinente** (`landmass`) | Polygon | Geschlossene Küstenlinien für Füllung, Meereswellen-Ringe (Offscreen-Compositing) und Clipping von Biomen. |
| **Seen / Binnengewässer** (`lake`) | Polygon | Uferkontur, innere Wellenringe und dunklerer Wasserton innerhalb einer Landmasse. |
| **Wälder** (`forest`) | Polygon | Prozedurales Befüllen mit überlappenden Baumkronen-Büscheln (Laub/Nadel/Dunkelwald) und südlichen Stämmen. |
| **Gebirgszonen** (`mountain_range`) | Polygon | Breite Bergmassive werden mit tiefensortierten (Y-sorted) Haupt- und Vorgebirgsgipfeln gefüllt. |
| **Hügel** (`hills`) | Polygon | Locker verteilte, halbkreisförmige, rechtsseitig schraffierte Hügelkuppen. |
| **Sümpfe / Moore** (`marsh`) | Polygon | Gestrichelte Wasserlinien und Schilfgras-Büschel, geclippt auf die Landmasse. |
| **Schnee / Eis** (`snow`) | Polygon | Helle Gletscher-/Schneeflächen mit sanften Kanten und weißen Gipfelkappen. |
| **Wüste / Dünen** (`desert`) | Polygon | Warme Sandlasur mit windgewehten Dünenbögen und feinen Punkten. |
| **Ödland / Asche** (`wasteland`) | Polygon | Abgedunkelte Vulkan-/Aschezone mit Rissen und Schraffur. |
| **Grasland / Ebene** (`grassland`) | Polygon | Dezente Aquarell- oder Wiesen-Akzentuierung. |
| **Flüsse & Bäche** (`river`) | Polyline | Verjüngen sich vom Quellbereich bis zur breiten, teils gegabelten Mündung (Tapered Stroke). |
| **Gebirgskämme** (`mountain_ridge`) | Polyline | Steuert die exakte Hauptachse für kettenartig gestaffelte 2.5D-Tuschegipfel. |
| **Straßen & Handelswege** (`road`, `trail`) | Polyline | Gestrichelte/durchgezogene Verbindungen zwischen Städten, Pässen und Häfen. |
| **Seerouten** (`sea_route`) | Polyline | Feine gepunktete Navigationslinien im offenen Wasser. |
| **Politische Grenzen** (`border`) | Polyline | Markierte Linien mit Abstand zu Küsten. |
| **Gebogene Regions- & Meeresnamen** (`curved_label`) | Polyline / Label | Bezier-/Pfadtext (`<textPath>` im SVG, rotierte Einzelglyphen im Canvas) mit Pergament-Halo. |
| **Städte, Dörfer, Burgen, Türme, Ruinen, Häfen** (`capital`, `city`, `town`, `village`, `castle`, `fortress`, `tower`, `ruins`, `port`) | Point | Semantische Icon-Symbole mit kollisionsvermeidender Beschriftung und variabler Größe. |
| **Einzelgipfel & Vulkane** (`peak`, `volcano`) | Point | Markante Landmarken mit individueller Höhe und optionaler Rauchfahne. |
| **Schiffe & Seeungeheuer** (`ship`, `sea_monster`) | Point | Dekorative Kartographie-Glyphen für offene Wasserflächen. |

## 2. Kanonischer Koordinatenraum
- Standard-Leinwand: `1200 × 720` logische Einheiten (`aspectRatio` anpassbar).
- Sämtliche Importer (SVG, GeoJSON/OSM, Bild-Vektorisierung, Text-to-Map) projizieren in diesen Raum mit einheitlicher Randmarge, sodass Stile, Rahmen, Kartusche und Kompassrose konsistent positioniert bleiben.
- Jeder Vektor-Eintrag besitzt eine eindeutige `id`, einen `kind`, optionale `name`, `layer`, `seed` und typspezifische `props`.

## 3. Erweiterbare Stil-Architektur (`StyleSpec v1`)
Ein Stil beschreibt rein deklarativ:
- **Palette** (Pergament/Ozean-Basis, Landfüllung, Tinte, Wälder, Gebirgslicht/Schatten, Schnee, Wüste, Asche, Fluss, Akzent)
- **Papier & Textur** (`parchment`, `watercolor`, `blueprint`, Vignette, Körnung, Falzlinien)
- **Küsten & Wellen** (Anzahl, Abstand, Strichstärke, Wellen-Amplitude)
- **Element-Renderer** (Berge: Schattenstil, Schraffurdichte, Schneegrenze, Skalierung; Wälder: Laub/Nadel-Stil, Dichte, Stamm-Anzeige; Flüsse: Verjüngung & Doppelkontur)
- **Typografie** (Display-, Regions- und Orts-Schriften, Tracking, Halo-Stärke)
- **Ornamente** (Rahmenstil, Eck-Schnörkel, Kartuschen-Stil, Kompassrose, Maßstab)

## 4. Stil-Labor (Lern-Pipeline für neue Stile)
1. **Lokale Analyse (ohne API-Key)**: Extrahiert dominierende Farben (Pergament, Wasser, Tinte, Wald, Schatten), Kontrast, Farbtemperatur, Linienanteil und Papierkörnung direkt aus Pixeldaten und generiert sowohl eine sofort ausführbare `StyleSpec` als auch eine deutsche Element-für-Element-Beschreibung.
2. **KI-Vision-Analyse (optional mit API-Key)**: Sendet das Referenzbild an den konfigurierten Anbieter (Gemini, OpenAI, Anthropic oder OpenAI-kompatibel) und erhält eine detaillierte Code-Replikationsanalyse je Elementtyp (Berge, Flüsse, Wälder, Meere, Seen, Städte, Burgen, Vegetation, Schnee, Typografie, Rahmen) sowie ein validiertes `StyleSpec`-JSON.
3. Beide Wege münden in derselben Stil-Bibliothek (`/api/styles`) und stehen unmittelbar für alle Karten zur Verfügung.

## 5. Sicherheit & Persistenz
- API-Schlüssel werden ausschließlich serverseitig in `data/config.local.json` (git-ignored) oder per Umgebungsvariable (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) gespeichert.
- `GET /api/config` liefert niemals Klartext-Keys an den Browser, sondern nur `{ configured, provider, maskedKey, textModel, visionModel, customBaseUrl }`.
- Projekte werden unter `data/projects/` und benutzerdefinierte Stile unter `data/styles/` als JSON abgelegt.
