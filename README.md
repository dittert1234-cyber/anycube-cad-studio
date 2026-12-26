# Anycube CAD Studio v1.1.0

Die bisherige Oberfläche bleibt als Startseite erhalten. Über den Button **OpenCascade CAD-Kern** öffnet sich die neue parametrische CAD-Arbeitsfläche.

## Aktueller Umfang des CAD-Kerns

- OpenCascade WebAssembly mit Replicad im Web Worker
- Parametrische Grundkörper: Quader, Zylinder und Kugel
- Kantenbearbeitung: Abrundung und Fase an Quader und Zylinder
- Zentrale axiale Durchgangsbohrung als echte Boolesche Operation
- Interaktive Three.js-Vorschau mit Orbit-Steuerung
- STL- und STEP-Export aus dem CAD-Volumenkörper
- Die bestehende Oberfläche bleibt erhalten

## Lokal bauen und testen

Voraussetzung: Node.js 20.19+ oder 22.12+.

1. Im Projektordner `npm install` ausführen.
2. `npm run build` ausführen.
3. `npm run dev` starten.
4. Die angezeigte lokale Adresse öffnen.
5. Die Startseite oder direkt `/kernel.html` aufrufen.

GitHub Pages kann TSX nicht direkt ausführen. Für die Kernel-Seite ist der Vite-Build erforderlich. Die OpenCascade-WASM-Datei wird beim Build als Asset eingebunden.

## Noch nicht Teil des Teststands

Gewinde, frei positionierbare Mehrfachbohrungen, Sacklöcher, Wandstärken, Baugruppen, native 3MF-Ausgabe und KI-gestützte Modellierung sind noch nicht freigegeben. Diese Funktionen werden erst nach eigenen Geometrie- und Exporttests ergänzt.
