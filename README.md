# Anycube CAD Studio v1.0.3

Alle Quelldateien liegen direkt in diesem Projektordner. `index.html`, `style.css` und `script.js` bleiben die bisherige produktive Oberfläche.

## CAD-Kern-Integration

Die neue Testoberfläche liegt unter `kernel.html`. Sie initialisiert Replicad/OpenCascade im Web Worker, erzeugt Quader, Zylinder und Kugeln als echte CAD-Volumenkörper und kann daraus STL-Dateien exportieren.

## Lokal bauen und testen

Voraussetzung: Node.js 20.19+ oder 22.12+.

1. Im Projektordner `npm install` ausführen.
2. `npm run build` ausführen.
3. `npm run dev` starten.
4. Die angezeigte lokale Adresse öffnen und `/kernel.html` aufrufen.
5. CAD-Kern initialisieren lassen, Grundkörper berechnen und STL herunterladen.

Wichtig: GitHub Pages führt TSX-Dateien nicht direkt aus. Die Kernel-Testseite benötigt den Vite-Build. Die bisherige statische Hauptseite bleibt in diesem Zwischenstand unverändert und funktionsfähig. Der Kernel-Code ist integriert, aber ein vollständiger Build-/Browser-Test konnte in dieser Umgebung mangels Paket-Download nicht ausgeführt werden.

Die OpenCascade-Initialisierung folgt dem Replicad-Muster: WASM im Web Worker laden und die Instanz mit `setOC` an Replicad übergeben.
