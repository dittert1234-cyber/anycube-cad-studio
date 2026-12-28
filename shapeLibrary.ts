/**
 * Anycube CAD Studio – zentrale, erweiterbare Formenbibliothek.
 *
 * Diese Datei ist bewusst nur der Katalog/Vertrag zwischen UI und Geometrie-Kern.
 * Ein Eintrag wird erst als "available" markiert, wenn der jeweilige Kernel-Builder
 * und seine Validierung implementiert sind. So zeigt die UI keine Schein-Funktionen.
 */
export type ShapeCategory =
  | 'basic' | 'rounded' | 'rotational' | 'profile'
  | 'mechanical' | 'fastener' | 'construction' | 'freeform';

export type KernelTarget = 'browser' | 'cadquery' | 'build123d' | 'planned';
export type ParameterKind = 'length' | 'angle' | 'integer' | 'boolean' | 'choice';

export interface ShapeParameter {
  key: string;
  label: string;
  kind: ParameterKind;
  unit?: 'mm' | 'deg';
  defaultValue: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  choices?: readonly string[];
  description?: string;
}

export interface ShapeDefinition {
  id: string;
  label: string;
  category: ShapeCategory;
  description: string;
  target: KernelTarget;
  available: boolean;
  parameters: readonly ShapeParameter[];
  tags: readonly string[];
}

const length = (key: string, label: string, value: number, min = 0.1, max = 2000): ShapeParameter =>
  ({ key, label, kind: 'length', unit: 'mm', defaultValue: value, min, max, step: 0.1 });
const integer = (key: string, label: string, value: number, min = 3, max = 128): ShapeParameter =>
  ({ key, label, kind: 'integer', defaultValue: value, min, max, step: 1 });
const angle = (key: string, label: string, value: number): ShapeParameter =>
  ({ key, label, kind: 'angle', unit: 'deg', defaultValue: value, min: 0, max: 360, step: 1 });

export const SHAPE_CATEGORIES: readonly { id: ShapeCategory; label: string; description: string }[] = [
  { id: 'basic', label: 'Grundkörper', description: 'Einfache geometrische Volumenkörper' },
  { id: 'rounded', label: 'Abgerundete Körper', description: 'Körper mit Radien und weichen Übergängen' },
  { id: 'rotational', label: 'Rotationskörper', description: 'Dreh- und rotationssymmetrische Geometrie' },
  { id: 'profile', label: 'Profile & Extrusionen', description: '2D-Konturen und technische Querschnitte' },
  { id: 'mechanical', label: 'Maschinenelemente', description: 'Zahnräder, Wellen, Federn und Lagerteile' },
  { id: 'fastener', label: 'Verbindungselemente', description: 'Schrauben, Muttern, Scheiben und Gewinde' },
  { id: 'construction', label: 'Konstruktionsfeatures', description: 'Bohrungen, Taschen, Rippen und Muster' },
  { id: 'freeform', label: 'Freiformen', description: 'Kurven, Flächen und organische Geometrie' },
];

export const SHAPE_LIBRARY: readonly ShapeDefinition[] = [
  { id: 'box', label: 'Quader', category: 'basic', description: 'Rechteckiger Grundkörper', target: 'browser', available: true, parameters: [length('width','Breite',40), length('depth','Tiefe',30), length('height','Höhe',20)], tags: ['block','rechteck'] },
  { id: 'cylinder', label: 'Zylinder', category: 'basic', description: 'Zylinder mit kreisförmiger Grundfläche', target: 'browser', available: true, parameters: [length('diameter','Durchmesser',30), length('height','Höhe',40), integer('segments','Segmentauflösung',64,12,256)], tags: ['rund','welle'] },
  { id: 'sphere', label: 'Kugel', category: 'basic', description: 'Vollständige Kugel', target: 'browser', available: true, parameters: [length('diameter','Durchmesser',30), integer('segments','Segmentauflösung',64,12,256)], tags: ['kugel','rund'] },
  { id: 'cone', label: 'Kegel', category: 'basic', description: 'Kegelstumpf oder spitzer Kegel', target: 'cadquery', available: false, parameters: [length('bottomDiameter','Unterer Durchmesser',30), length('topDiameter','Oberer Durchmesser',0.1), length('height','Höhe',40)], tags: ['kegel','konisch'] },
  { id: 'pyramid', label: 'Pyramide', category: 'basic', description: 'Pyramide mit wählbarer Grundkante', target: 'planned', available: false, parameters: [length('baseWidth','Grundbreite',30), length('baseDepth','Grundtiefe',30), length('height','Höhe',40), integer('sides','Grundkanten',4,3,12)], tags: ['pyramide'] },
  { id: 'prism', label: 'Regelprisma', category: 'basic', description: 'Prisma mit regelmäßigem Vieleck als Grundfläche', target: 'planned', available: false, parameters: [length('diameter','Umkreisdurchmesser',30), length('height','Höhe',40), integer('sides','Seitenzahl',6,3,64)], tags: ['prisma','polygon'] },
  { id: 'ellipsoid', label: 'Ellipsoid', category: 'basic', description: 'Elliptischer Körper mit drei Achsen', target: 'planned', available: false, parameters: [length('xDiameter','X-Durchmesser',40), length('yDiameter','Y-Durchmesser',30), length('zDiameter','Z-Durchmesser',20)], tags: ['ellipsoid','oval'] },
  { id: 'wedge', label: 'Keil', category: 'basic', description: 'Prismatischer Keilkörper', target: 'planned', available: false, parameters: [length('width','Breite',40), length('depth','Tiefe',30), length('height','Höhe',20), angle('slope','Neigung',30)], tags: ['keil'] },
  { id: 'torus', label: 'Torus', category: 'rotational', description: 'Ringkörper mit kreisförmigem Querschnitt', target: 'cadquery', available: false, parameters: [length('majorRadius','Hauptradius',25), length('minorRadius','Rohradius',5)], tags: ['ring','donut'] },
  { id: 'pipe', label: 'Rohr', category: 'rotational', description: 'Hohlzylinder mit definierter Wandstärke', target: 'planned', available: false, parameters: [length('outerDiameter','Außendurchmesser',30), length('wallThickness','Wandstärke',2), length('length','Länge',60)], tags: ['rohr','hohlkörper'] },
  { id: 'capsule', label: 'Kapsel', category: 'rounded', description: 'Zylinder mit halbkugelförmigen Enden', target: 'planned', available: false, parameters: [length('diameter','Durchmesser',20), length('overallLength','Gesamtlänge',60)], tags: ['kapsel','abgerundet'] },
  { id: 'rounded-box', label: 'Verrundeter Quader', category: 'rounded', description: 'Quader mit definiertem Eckradius', target: 'cadquery', available: false, parameters: [length('width','Breite',40), length('depth','Tiefe',30), length('height','Höhe',20), length('radius','Eckradius',3)], tags: ['radius','gehäuse'] },
  { id: 'tube-profile', label: 'Hohlprofil', category: 'profile', description: 'Extrudiertes Profil mit Innenkontur', target: 'planned', available: false, parameters: [length('width','Außenbreite',30), length('height','Außenhöhe',30), length('wall','Wandstärke',2), length('length','Länge',60)], tags: ['profil','hohlprofil'] },
  { id: 'angle-profile', label: 'Winkelprofil L', category: 'profile', description: 'L-Profil mit Schenkellängen und Materialstärke', target: 'planned', available: false, parameters: [length('legA','Schenkel A',30), length('legB','Schenkel B',30), length('thickness','Materialstärke',3), length('length','Länge',60)], tags: ['winkel','l-profil'] },
  { id: 'channel-profile', label: 'U-Profil', category: 'profile', description: 'U-Profil mit Steg und zwei Flanschen', target: 'planned', available: false, parameters: [length('width','Breite',40), length('height','Höhe',30), length('thickness','Materialstärke',3), length('length','Länge',60)], tags: ['u-profil','profil'] },
  { id: 'i-profile', label: 'I-/H-Profil', category: 'profile', description: 'Doppel-T-Profil mit Steg und Flanschen', target: 'planned', available: false, parameters: [length('width','Flanschbreite',40), length('height','Profilhöhe',60), length('web','Stegdicke',3), length('flange','Flanschdicke',4), length('length','Länge',100)], tags: ['i-profil','h-profil'] },
  { id: 'gear-spur', label: 'Stirnrad', category: 'mechanical', description: 'Evolventen-Stirnrad mit Modul und Zähnezahl', target: 'planned', available: false, parameters: [length('module','Modul',2,0.2,10), integer('teeth','Zähnezahl',24,6,200), length('thickness','Breite',10), length('bore','Bohrung',6)], tags: ['zahnrad','getriebe'] },
  { id: 'pulley', label: 'Riemenscheibe', category: 'mechanical', description: 'Scheibe mit Nabe und optionaler Nut', target: 'planned', available: false, parameters: [length('diameter','Durchmesser',60), length('width','Breite',15), length('bore','Bohrung',8), length('groove','Nutentiefe',2)], tags: ['riemenscheibe'] },
  { id: 'spring', label: 'Schraubenfeder', category: 'mechanical', description: 'Helix mit Drahtdurchmesser und Windungszahl', target: 'planned', available: false, parameters: [length('wireDiameter','Drahtdurchmesser',2), length('coilDiameter','Windungsdurchmesser',20), length('height','Federhöhe',40), integer('turns','Windungen',8,1,100)], tags: ['feder','helix'] },
  { id: 'shaft', label: 'Welle', category: 'mechanical', description: 'Abgestufte Welle mit Absätzen und Freistichen', target: 'planned', available: false, parameters: [length('diameterA','Abschnitt A',12), length('diameterB','Abschnitt B',18), length('length','Gesamtlänge',80)], tags: ['welle','drehteil'] },
  { id: 'bearing-block', label: 'Lagerbock', category: 'mechanical', description: 'Montagekörper mit Lagerbohrung und Befestigung', target: 'planned', available: false, parameters: [length('width','Breite',50), length('depth','Tiefe',30), length('height','Höhe',35), length('bore','Lagerbohrung',20)], tags: ['lager','halter'] },
  { id: 'hex-nut', label: 'Sechskantmutter', category: 'fastener', description: 'Normnahe Mutter mit Schlüsselweite und Gewinde', target: 'planned', available: false, parameters: [length('acrossFlats','Schlüsselweite',13), length('height','Höhe',6.5), length('threadDiameter','Gewindenenndurchmesser',8)], tags: ['mutter','sechskant','gewinde'] },
  { id: 'bolt', label: 'Sechskantschraube', category: 'fastener', description: 'Schraube mit Kopf, Schaft und Gewinde', target: 'planned', available: false, parameters: [length('threadDiameter','Nenndurchmesser',8), length('length','Schaftlänge',30), length('headWidth','Kopfweite',13), length('headHeight','Kopfhöhe',5)], tags: ['schraube','gewinde'] },
  { id: 'washer', label: 'Unterlegscheibe', category: 'fastener', description: 'Flache Ringscheibe mit Innen- und Außendurchmesser', target: 'planned', available: false, parameters: [length('outerDiameter','Außendurchmesser',16), length('innerDiameter','Innendurchmesser',8), length('thickness','Dicke',1.6)], tags: ['scheibe','ring'] },
  { id: 'hole', label: 'Bohrung', category: 'construction', description: 'Durchgangs- oder Sackloch mit Position und Durchmesser', target: 'browser', available: true, parameters: [length('diameter','Durchmesser',6), length('depth','Tiefe',10)], tags: ['bohrung','loch'] },
  { id: 'slot', label: 'Langloch', category: 'construction', description: 'Gerades Langloch mit Endradien', target: 'planned', available: false, parameters: [length('width','Breite',6), length('length','Länge',20), length('depth','Tiefe',10)], tags: ['langloch','nut'] },
  { id: 'pocket', label: 'Tasche', category: 'construction', description: 'Geschlossene oder offene Materialaussparung', target: 'planned', available: false, parameters: [length('width','Breite',20), length('depth','Tiefe',15), length('cutDepth','Taschentiefe',5)], tags: ['tasche','aussparung'] },
  { id: 'rib', label: 'Versteifungsrippe', category: 'construction', description: 'Dünne Rippe zur lokalen Bauteilversteifung', target: 'planned', available: false, parameters: [length('thickness','Dicke',2), length('height','Höhe',15), length('length','Länge',30)], tags: ['rippe','versteifung'] },
  { id: 'linear-pattern', label: 'Lineares Muster', category: 'construction', description: 'Wiederholung eines Features entlang einer Richtung', target: 'planned', available: false, parameters: [integer('count','Anzahl',4,2,200), length('spacing','Abstand',10)], tags: ['muster','array'] },
  { id: 'circular-pattern', label: 'Kreismuster', category: 'construction', description: 'Wiederholung eines Features um eine Achse', target: 'planned', available: false, parameters: [integer('count','Anzahl',6,2,200), angle('sweep','Winkel',360)], tags: ['muster','kreis'] },
  { id: 'sweep', label: 'Austragung entlang Pfad', category: 'freeform', description: 'Profil entlang einer Kurve führen', target: 'planned', available: false, parameters: [], tags: ['sweep','pfad'] },
  { id: 'loft', label: 'Übergang (Loft)', category: 'freeform', description: 'Volumen aus mehreren Querschnitten aufbauen', target: 'planned', available: false, parameters: [], tags: ['loft','übergang'] },
];

export function getShapesByCategory(category: ShapeCategory): ShapeDefinition[] {
  return SHAPE_LIBRARY.filter((shape) => shape.category === category);
}

export function searchShapes(query: string): ShapeDefinition[] {
  const normalized = query.trim().toLocaleLowerCase('de-DE');
  if (!normalized) return [...SHAPE_LIBRARY];
  return SHAPE_LIBRARY.filter((shape) =>
    [shape.label, shape.description, shape.id, ...shape.tags]
      .some((value) => value.toLocaleLowerCase('de-DE').includes(normalized)),
  );
}

export function getShapeById(id: string): ShapeDefinition | undefined {
  return SHAPE_LIBRARY.find((shape) => shape.id === id);
}
