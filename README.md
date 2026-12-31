<img src="assets/icon.svg" width="64" height="64" alt="">

# MapBuilder

Generatives Kartographie-Studio mit kanonischer Vektor-Schicht (Polygone, Polylines, Punkte) und prozeduralen Stil-Renderern.

## Android (Obtainium)
- **Repository-URL für Obtainium:** `https://github.com/Sandronym/mapbuilder`
- Lädt automatisch die signierte APK (`MapBuilder-v*.apk`) aus den GitHub Releases und aktualisiert kontinuierlich über dieselbe Signatur.
- Vollständig offline nutzbar inkl. lokalem Web-Server in der App, Touch-Pinch-Zoom, Datei-Import (Bilder/SVG/GeoJSON), Export nach `Downloads/MapBuilder/`, optionaler KI-API-Anbindung und integriertem **Hausmeister** (Notizen, Karten-Screenshots, Troubles-Log & `.zip`-Export/Teilen).

## Desktop / Web
```bash
node server/index.js
# → http://127.0.0.1:4173
```

## Tests & APK-Build
```bash
node --test tests/mapbuilder.test.js
bash scripts/build-apk.sh
```

Architektur-Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
