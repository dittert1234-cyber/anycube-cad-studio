export type ImportCategory = '3d-mesh' | '2d-vector' | 'image-reference' | 'cad-exchange';
export type ImportFormat = {
  extension: string;
  label: string;
  category: ImportCategory;
  status: 'supported' | 'planned';
  description: string;
};

export const IMPORT_FORMATS: ImportFormat[] = [
  { extension: 'stl', label: 'STL', category: '3d-mesh', status: 'supported', description: 'Dreiecksnetz für 3D-Druck' },
  { extension: '3mf', label: '3MF', category: '3d-mesh', status: 'supported', description: '3D-Druckprojekt' },
  { extension: 'obj', label: 'OBJ', category: '3d-mesh', status: 'supported', description: 'Polygonmodell' },
  { extension: 'glb', label: 'GLB', category: '3d-mesh', status: 'supported', description: '3D-Modell mit eingebetteten Daten' },
  { extension: 'gltf', label: 'GLTF', category: '3d-mesh', status: 'supported', description: '3D-Modellformat' },
  { extension: 'svg', label: 'SVG', category: '2d-vector', status: 'supported', description: 'Vektorgrafik als Referenz' },
  { extension: 'png', label: 'PNG', category: 'image-reference', status: 'supported', description: 'Bildvorlage' },
  { extension: 'jpg', label: 'JPG/JPEG', category: 'image-reference', status: 'supported', description: 'Bildvorlage' },
  { extension: 'jpeg', label: 'JPG/JPEG', category: 'image-reference', status: 'supported', description: 'Bildvorlage' },
  { extension: 'webp', label: 'WEBP', category: 'image-reference', status: 'supported', description: 'Bildvorlage' },
  { extension: 'step', label: 'STEP', category: 'cad-exchange', status: 'planned', description: 'Parametrienaustausch / B-Rep' },
  { extension: 'stp', label: 'STEP', category: 'cad-exchange', status: 'planned', description: 'Parametrienaustausch / B-Rep' },
  { extension: 'iges', label: 'IGES', category: 'cad-exchange', status: 'planned', description: 'CAD-Austauschformat' },
  { extension: 'igs', label: 'IGES', category: 'cad-exchange', status: 'planned', description: 'CAD-Austauschformat' },
  { extension: 'brep', label: 'BREP', category: 'cad-exchange', status: 'planned', description: 'OpenCascade-B-Rep' },
  { extension: 'dxf', label: 'DXF', category: '2d-vector', status: 'planned', description: 'Technische 2D-Zeichnung' },
  { extension: 'dwg', label: 'DWG', category: '2d-vector', status: 'planned', description: 'CAD-Zeichnung (optional)' },
];

const byExtension = new Map(IMPORT_FORMATS.map((format) => [format.extension, format]));

export function detectImportFormat(fileName: string): ImportFormat | null {
  const extension = fileName.split('.').pop()?.trim().toLowerCase() ?? '';
  return byExtension.get(extension) ?? null;
}

export const SUPPORTED_IMPORT_ACCEPT = IMPORT_FORMATS
  .filter((format) => format.status === 'supported')
  .map((format) => `.${format.extension}`)
  .join(',');
