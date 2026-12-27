# Anycube CAD Studio v1.11.0

Die bisherige Oberfläche bleibt als Startseite erhalten. Über den Button **OpenCascade CAD-Kern** öffnet sich die parametrische CAD-Arbeitsfläche.

## Aktueller Umfang des CAD-Kerns

- OpenCascade WebAssembly mit Replicad im Web Worker
- Parametrische Grundkörper: Quader, Zylinder, Kugel und frei gezeichnete 2D-Skizzen
- Geschlossene XY-Profile mit echter Replicad/OpenCascade-Extrusion, einstellbarer Extrusionshöhe und numerisch editierbaren X/Y-Koordinaten für jeden Skizzenpunkt
- Kantenbearbeitung: Abrundung und Fase an Quadern, Zylindern und extrudierten Skizzenprofilen
- Zweiter parametrischer Körper (Quader, Zylinder oder Kugel) mit boolescher Vereinigung, Differenz und Schnittmenge; Maße und Position sind einstellbar
- Bis zu 32 frei positionierbare Durchgangsbohrungen als echte boolesche Operationen
- ISO-Metrik-Außen- und Innengewinde M3, M4, M5, M6, M8, M10 und M12 als echte Helix
- Durchgangs- und Sacklochbohrungen mit einstellbarer Tiefe
- Hohlkörper aus Quadern und Zylindern mit einstellbarer Wand-, Boden- und Deckelstärke; geschlossene Hohlkugeln
- Interaktive Three.js-Vorschau mit Orbit-Steuerung
- STL-, STEP- und nativer 3MF-Export aus derselben CAD-Netzgeometrie (Einheit mm)
- Zentraler, erweiterbarer Import-Manager mit Dateityp-Erkennung, gruppierter Formatübersicht, Dateiauswahl und Drag & Drop
- Direkt importierbar: STL, 3MF, OBJ, GLB, GLTF, SVG, PNG, JPG/JPEG und WEBP
- Als nächste CAD-Importe vorgemerkt und bereits als Dateitypen erkannt: STEP/STP, IGES/IGS, BREP, DXF und optional DWG
- Mesh-Dateien werden als 3D-Vorschau geladen; SVG und Rasterbilder können als visuelle Referenz eingebunden werden
- Importierte Meshes sind noch keine parametrischen OpenCascade-B-Rep-Körper; STEP/IGES/DXF/DWG-Import und Mesh-zu-B-Rep-Konvertierung folgen später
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

Sacklochgewinde, Baugruppen, mehrere dauerhaft verwaltete unabhängige Körper, Import von STL/STEP/3MF und weiterführende KI-gestützte Modellierung sind noch nicht freigegeben. Die aktuelle Mehrkörperfunktion verarbeitet einen zusätzlichen parametrischen Körper pro Berechnung. Skizzen-Extrusionen unterstützen derzeit einfache geschlossene Konturen mit bis zu 80 Punkten; Hohlkörper auf Extrusionen folgen später. Außengewinde sind auf Zylinder begrenzt; Innengewinde verlaufen derzeit entlang der Z-Achse. Diese Funktionen werden erst nach eigenen Geometrie- und Exporttests ergänzt.

## Qualitätsstatus

Der Feature-Branch wurde mit TypeScript-/Vite-Build und automatisierten Playwright-Browserprüfungen geprüft. Die Tests decken unter anderem Skizzenkoordinaten, Extrusion, Kantenbearbeitung sowie die drei booleschen Operationen ab. Das ist ein geprüfter Entwicklungsstand, aber noch keine Freigabe als produktionsreifes CAD-System.
