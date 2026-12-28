import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { KernelClient } from './kernelClient';
import { installAnycubeBridge, mergePrimitiveParameters } from './aiBridge';
import { validateCadPlan } from './cadAgent';
import type { BooleanDefinition, CadEdgeData, CadFaceMesh, CadKernelStatus, EdgeTreatment, HoleDefinition, PrimitiveKind, PrimitiveParameters, ThreadSize } from './kernelTypes';
import { validateFigureCadDocument, type FigureCadDocument, type FigurePart } from './figureTypes';
import { detectImportFormat, SUPPORTED_IMPORT_ACCEPT, IMPORT_FORMATS } from './importManager';
import { loadLatestCadProject, saveCadProject, type CadDocument } from './cadStorage';

const names: Record<PrimitiveKind, string> = { box: 'Quader', cylinder: 'Zylinder', sphere: 'Kugel', extrusion: 'Skizze' };
const initial: PrimitiveParameters = {
  kind: 'box', width: 40, depth: 30, height: 20, diameter: 30,
  edgeTreatment: 'none', edgeAmount: 2, holes: [], thread: null, hollow: null, sketchPoints: [], booleanOperation: null,
};

export default function App() {
  const client = useRef<KernelClient | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  // Exactly one visible model is allowed in the viewport, regardless of whether
  // it came from the OpenCascade kernel or from a file import.
  const activeModelRef = useRef<THREE.Object3D | null>(null);
  const disposeThreeObject = (root: THREE.Object3D) => {
    root.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      materials.forEach((material) => {
        Object.values(material).forEach((value) => {
          if (value instanceof THREE.Texture) value.dispose();
        });
        material.dispose();
      });
    });
  };
  const replaceActiveModel = (next: THREE.Object3D | null) => {
    const scene = sceneRef.current;
    const previous = activeModelRef.current;
    if (previous) {
      scene?.remove(previous);
      disposeThreeObject(previous);
      activeModelRef.current = null;
    }
    if (next) {
      activeModelRef.current = next;
      scene?.add(next);
    }
  };
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const nextHoleId = useRef(1);
  const [activePage, setActivePage] = useState<'cad' | 'templates' | 'ai' | 'assembly' | 'import'>('cad');
  const [params, setParams] = useState<PrimitiveParameters>(initial);
  const [storageReady, setStorageReady] = useState(false);
  const [storageStatus, setStorageStatus] = useState('Cloud-Speicher wird verbunden …');
  const [holeDraft, setHoleDraft] = useState<{ x: number; y: number; diameter: number; depth: number | null }>({ x: 0, y: 0, diameter: 6, depth: null });
  const [threadSize, setThreadSize] = useState<ThreadSize>('M6');
  const [threadMode, setThreadMode] = useState<'external' | 'internal'>('external');
  const [threadDraft, setThreadDraft] = useState({ x: 0, y: 0, z: 0, depth: 12 });
  const [status, setStatus] = useState<CadKernelStatus>('not-initialized');
  const [message, setMessage] = useState('OpenCascade wird geladen …');
  const [busy, setBusy] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [stl, setStl] = useState<ArrayBuffer | null>(null);
  const [cadFaces, setCadFaces] = useState<CadFaceMesh[] | null>(null);
  const [cadEdges, setCadEdges] = useState<CadEdgeData[] | null>(null);
  const [selectedCadEdge, setSelectedCadEdge] = useState<CadEdgeData | null>(null);
  const [edgeTargetLength, setEdgeTargetLength] = useState('');
  const [selectedEdgeColor, setSelectedEdgeColor] = useState('#ffb52e');
  const [showEdgeColorPicker, setShowEdgeColorPicker] = useState(false);
  const selectedEdgeMeshRef = useRef<THREE.Line | null>(null);
  const [selectedCadFace, setSelectedCadFace] = useState<CadFaceMesh | null>(null);
  const [selectedFaceColor, setSelectedFaceColor] = useState('#ffb52e');
  const [showFaceColorPicker, setShowFaceColorPicker] = useState(false);
  const selectedFaceColorRef = useRef('#ffb52e');
  const selectedFaceMeshRef = useRef<THREE.Mesh | null>(null);
  const [step, setStep] = useState<ArrayBuffer | null>(null);
  const [threeMf, setThreeMf] = useState<ArrayBuffer | null>(null);
  const [importStatus, setImportStatus] = useState('Noch keine Datei importiert.');
  const [builtParams, setBuiltParams] = useState<PrimitiveParameters | null>(null);
  const [figureJson, setFigureJson] = useState('');
  const [assemblyPartName, setAssemblyPartName] = useState('Neues Bauteil');
  const [assemblyPartKind, setAssemblyPartKind] = useState<'box' | 'cylinder' | 'sphere'>('box');
  const [assemblyPartMode, setAssemblyPartMode] = useState<'separate' | 'union'>('separate');
  const [assemblyPartWidth, setAssemblyPartWidth] = useState(20);
  const [assemblyPartDepth, setAssemblyPartDepth] = useState(20);
  const [assemblyPartHeight, setAssemblyPartHeight] = useState(10);
  const [assemblyThreadEnabled, setAssemblyThreadEnabled] = useState(false);
  const [assemblyThreadMode, setAssemblyThreadMode] = useState<'internal' | 'external'>('internal');
  const [assemblyThreadSize, setAssemblyThreadSize] = useState<ThreadSize>('M8');
  const [assemblyThreadDepth, setAssemblyThreadDepth] = useState(8);
  const [assemblyThreadStart, setAssemblyThreadStart] = useState(1);
  const [assemblyThreadClearance, setAssemblyThreadClearance] = useState(0.2);
  const [assemblyPartX, setAssemblyPartX] = useState(0);
  const [assemblyPartY, setAssemblyPartY] = useState(0);
  const [assemblyPartZ, setAssemblyPartZ] = useState(0);
  const [constructionType, setConstructionType] = useState<'angle' | 'knob' | 'grip' | 'clamp' | 'towel'>('angle');
  const [construction, setConstruction] = useState({ length: 80, width: 30, height: 50, thickness: 5, angle: 90, diameter: 24, spacing: 100, gap: 25 });
  const [builtFigureJson, setBuiltFigureJson] = useState<string | null>(null);
  const BUILD123D_URL = 'https://anycube-build123d.onrender.com';
  const CADQUERY_URL = 'https://anycube-cadquery.onrender.com';
  const [build123dStatus, setBuild123dStatus] = useState('Noch nicht verbunden.');
  const [waveSpeedFile, setWaveSpeedFile] = useState<File | null>(null);
  const [waveSpeedTargetWidth, setWaveSpeedTargetWidth] = useState(60);
  const [waveSpeedTargetLength, setWaveSpeedTargetLength] = useState(60);
  const [waveSpeedTargetHeight, setWaveSpeedTargetHeight] = useState(100);
  const [waveSpeedBusy, setWaveSpeedBusy] = useState(false);
  const [waveSpeedId, setWaveSpeedId] = useState('');
  const [waveSpeedStatus, setWaveSpeedStatus] = useState('Noch kein Bild-zu-3D-Auftrag gestartet.');
  const [waveSpeedDetails, setWaveSpeedDetails] = useState('');
  const [spardoseDiameter, setSpardoseDiameter] = useState(50);
  const [spardoseHeight, setSpardoseHeight] = useState(90);
  const [spardoseWall, setSpardoseWall] = useState(2.4);
  const [spardoseBottom, setSpardoseBottom] = useState(3);
  const [spardoseThread, setSpardoseThread] = useState<ThreadSize>('M12');
  const [spardoseThreadDepth, setSpardoseThreadDepth] = useState(8);
  const [spardoseBusy, setSpardoseBusy] = useState(false);
  const [spardoseLidStl, setSpardoseLidStl] = useState<ArrayBuffer | null>(null);
  const [spardoseLidStep, setSpardoseLidStep] = useState<ArrayBuffer | null>(null);
  const [spardoseLid3mf, setSpardoseLid3mf] = useState<ArrayBuffer | null>(null);
  const [spardoseStatus, setSpardoseStatus] = useState('Spardosen-Vorlage bereit.');
  const modelOutOfDate = builtFigureJson !== null
    ? builtFigureJson !== figureJson
    : builtParams !== null && JSON.stringify(builtParams) !== JSON.stringify(params);

  useEffect(() => {
    let active = true;
    loadLatestCadProject()
      .then((project) => {
        if (!active) return;
        if (project?.document) {
          const saved = project.document;
          if (saved.params && typeof saved.params === 'object') setParams(saved.params as PrimitiveParameters);
          if (saved.builtParams && typeof saved.builtParams === 'object') setBuiltParams(saved.builtParams as PrimitiveParameters);
          if (typeof saved.figureJson === 'string') setFigureJson(saved.figureJson);
          if (typeof saved.builtFigureJson === 'string' || saved.builtFigureJson === null) setBuiltFigureJson(saved.builtFigureJson);
          if (typeof saved.constructionType === 'string') setConstructionType(saved.constructionType as typeof constructionType);
          if (saved.construction && typeof saved.construction === 'object') setConstruction(saved.construction as typeof construction);
          setStorageStatus('Letzter Cloud-Speicherstand geladen');
        } else { setStorageStatus('Cloud-Speicher bereit'); }
      })
      .catch((error) => { if (active) setStorageStatus(error instanceof Error ? error.message : 'Cloud-Laden fehlgeschlagen'); })
      .finally(() => { if (active) setStorageReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    const document: CadDocument = { params, builtParams, figureJson, builtFigureJson, constructionType, construction };
    const timeout = window.setTimeout(() => {
      setStorageStatus('Änderungen werden gespeichert …');
      saveCadProject(document)
        .then(() => setStorageStatus('In Supabase gespeichert'))
        .catch((error) => setStorageStatus(error instanceof Error ? 'Speichern fehlgeschlagen: ' + error.message : 'Speichern fehlgeschlagen'));
    }, 1200);
    return () => window.clearTimeout(timeout);
  }, [storageReady, params, builtParams, figureJson, builtFigureJson, constructionType, construction]);

  useEffect(() => {
    const c = new KernelClient((next, text) => { setStatus(next); setMessage(text); });
    client.current = c;
    c.initialize().catch((error) => { setStatus('error'); setMessage(error instanceof Error ? error.message : String(error)); });
    return () => { c.dispose(); client.current = null; };
  }, []);

  useEffect(() => {
    const bridge = {
      version: '1.0' as const,
      getStatus: () => ({ ready: status === 'ready', busy, kernel: status, parameters: structuredClone(params), modelBuilt: stl !== null }),
      createPrimitive: async (input?: Record<string, unknown>) => {
        if (!client.current || status !== 'ready') return { ok: false, message: 'OpenCascade ist noch nicht bereit.' };
        if (busy) return { ok: false, message: 'Der CAD-Kern bearbeitet bereits einen Auftrag.' };
        setBusy(true); setOperationError(null); setMessage('KI-Schnittstelle: CAD-Modell wird berechnet …');
        try {
          const next = input ? mergePrimitiveParameters(params, input) : structuredClone(params);
          const result = await client.current.createPrimitive(next);
          if (result.type !== 'primitive-result') throw new Error(result.message);
          setParams(next); setStl(result.stl); setCadFaces(result.faces ?? []); setCadEdges(result.edges ?? []);
          setSelectedCadFace(null); setSelectedCadEdge(null); setStep(result.step); setThreeMf(result.threeMf);
          setBuiltParams(structuredClone(next)); setBuiltFigureJson(null); setActivePage('cad');
          setMessage('KI-Schnittstelle: ' + result.message);
          return { ok: true, message: result.message };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          setOperationError(message); setMessage(message); return { ok: false, message };
        } finally { setBusy(false); }
      },
      getScreenshot: () => { const canvas = viewportRef.current?.querySelector('canvas'); return canvas ? canvas.toDataURL('image/png') : null; },
    };
    return installAnycubeBridge(bridge);
  }, [status, busy, params, stl]);
  useEffect(() => {
    const host = viewportRef.current;
    if (!host) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#111a23');
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 10000);
    camera.position.set(100, 90, 110);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const handleCadFacePick = (event: globalThis.MouseEvent) => {
      const model = activeModelRef.current; if (!model) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1; pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObject(model, true).find((item) => item.object instanceof THREE.Mesh);
      if (selectedFaceMeshRef.current) { const oldMaterial = selectedFaceMeshRef.current.material as THREE.MeshStandardMaterial; oldMaterial.color.set('#91cbd4'); oldMaterial.emissive.set('#000000'); selectedFaceMeshRef.current = null; }
      if (!hit) { setSelectedCadFace(null); return; }
      const mesh = hit.object as THREE.Mesh; const face = mesh.userData.occtFace as CadFaceMesh | undefined;
      if (!face) { setSelectedCadFace(null); return; }
      const material = mesh.material as THREE.MeshStandardMaterial; material.color.set(selectedFaceColorRef.current); material.emissive.set('#6b3b00');
      selectedFaceMeshRef.current = mesh; setSelectedCadFace(face); setShowEdgeColorPicker(false);
    };
    renderer.domElement.addEventListener('click', handleCadFacePick);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controlsRef.current = controls;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x263442, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(80, 120, 100);
    scene.add(key);
    const buildPlate = new THREE.Mesh(
      new THREE.PlaneGeometry(220, 220),
      new THREE.MeshStandardMaterial({ color: '#30383b', metalness: 0.12, roughness: 0.88, side: THREE.DoubleSide })
    );
    buildPlate.position.z = -0.35;
    scene.add(buildPlate);
    const bedGrid = new THREE.GridHelper(220, 44, 0x9aa7a7, 0x596568);
    bedGrid.rotation.x = Math.PI / 2;
    bedGrid.position.z = -0.18;
    scene.add(bedGrid);
    const bedBorderPoints = [
      new THREE.Vector3(-110, -110, -0.12), new THREE.Vector3(110, -110, -0.12),
      new THREE.Vector3(110, 110, -0.12), new THREE.Vector3(-110, 110, -0.12),
      new THREE.Vector3(-110, -110, -0.12)
    ];
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(bedBorderPoints), new THREE.LineBasicMaterial({ color: '#42bca9' })));
    const axes = new THREE.AxesHelper(65);
    axes.position.set(-110, -110, 0);
    scene.add(axes);
    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;

    const resize = () => {
      const width = Math.max(host.clientWidth, 1);
      const height = Math.max(host.clientHeight, 1);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('click', handleCadFacePick);
      renderer.dispose();
      if (activeModelRef.current) {
        disposeThreeObject(activeModelRef.current);
        activeModelRef.current = null;
      }
      host.removeChild(renderer.domElement);
      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      controlsRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!stl || !sceneRef.current || !cameraRef.current || !controlsRef.current) return;
    let preview: THREE.Object3D;
    if (cadFaces && cadFaces.length) {
      const group = new THREE.Group();
      const bounds = new THREE.Box3();
      for (const face of cadFaces) for (let i = 0; i + 2 < face.vertices.length; i += 3) bounds.expandByPoint(new THREE.Vector3(face.vertices[i], face.vertices[i + 1], face.vertices[i + 2]));
      const center = bounds.getCenter(new THREE.Vector3());
      for (const face of cadFaces) {
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(face.vertices.length);
        for (let i = 0; i < face.vertices.length; i += 3) { positions[i] = face.vertices[i] - center.x; positions[i + 1] = face.vertices[i + 1] - center.y; positions[i + 2] = face.vertices[i + 2] - center.z; }
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setIndex(face.triangles);
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#91cbd4', metalness: 0.18, roughness: 0.42, side: THREE.DoubleSide }));
        mesh.userData.occtFaceId = face.faceId; mesh.userData.occtFace = face; group.add(mesh);
      }
      group.position.z = -(bounds.min.z - center.z);
      preview = group;
      const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 10);
      cameraRef.current.position.set(radius * 2.2, radius * 1.8, radius * 2.4);
      cameraRef.current.near = Math.max(radius / 100, 0.01); cameraRef.current.far = radius * 100;
    } else {
      const geometry = new STLLoader().parse(stl.slice(0)); geometry.computeVertexNormals(); geometry.computeBoundingBox();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#91cbd4', metalness: 0.18, roughness: 0.42 }));
      geometry.computeBoundingSphere();
      const center = geometry.boundingSphere?.center ?? new THREE.Vector3();
      mesh.position.sub(center);
      if (geometry.boundingBox) mesh.position.z += -(geometry.boundingBox.min.z - center.z);
      preview = mesh;
      const radius = Math.max(geometry.boundingSphere?.radius ?? 50, 10);
      cameraRef.current.position.set(radius * 2.2, radius * 1.8, radius * 2.4);
      cameraRef.current.near = Math.max(radius / 100, 0.01); cameraRef.current.far = radius * 100;
    }
    cameraRef.current.updateProjectionMatrix(); replaceActiveModel(preview);
    controlsRef.current.target.set(0, 0, 0); controlsRef.current.update();
    setSelectedCadFace(null); setSelectedCadEdge(null); selectedFaceMeshRef.current = null; selectedEdgeMeshRef.current = null;
  }, [stl, cadFaces]);

  const importFile = async (file: File, targetFootprint?: { width: number; length: number; height: number }) => {
    const detectedFormat = detectImportFormat(file.name);
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    try {
      if (!detectedFormat) throw new Error('Dateityp unbekannt. Unterstützt: STL, 3MF, OBJ, GLB, GLTF, SVG, PNG, JPG und WEBP.');
      if (detectedFormat.status === 'planned') throw new Error(`${detectedFormat.label} wurde erkannt, der passende CAD-Importer ist aber noch nicht eingebaut.`);
      setCadFaces(null); setCadEdges(null); setSelectedCadFace(null); setSelectedCadEdge(null);
      let object: THREE.Object3D;
      if (extension === 'stl') {
        const geometry = new STLLoader().parse(await file.arrayBuffer());
        geometry.computeVertexNormals();
        object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#91cbd4', metalness: 0.15, roughness: 0.45 }));
      } else if (extension === '3mf') {
        object = new ThreeMFLoader().parse(await file.arrayBuffer());
      } else if (extension === 'obj') {
        object = new OBJLoader().parse(await file.text());
      } else if (extension === 'glb' || extension === 'gltf') {
        const gltfData = await file.arrayBuffer();
        object = await new Promise<THREE.Object3D>((resolve, reject) => {
          new GLTFLoader().parse(gltfData, '', (gltf) => resolve(gltf.scene), reject);
        });
      } else if (extension === 'svg') {
        const parsed = new SVGLoader().parse(await file.text());
        const group = new THREE.Group();
        for (const path of parsed.paths) {
          for (const shape of SVGLoader.createShapes(path)) {
            group.add(new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: path.color, side: THREE.DoubleSide })));
          }
        }
        group.scale.set(0.2, -0.2, 0.2);
        object = group;
      } else if (['png', 'jpg', 'jpeg', 'webp'].includes(extension)) {
        const url = URL.createObjectURL(file);
        const texture = await new THREE.TextureLoader().loadAsync(url);
        const image = texture.image as HTMLImageElement;
        object = new THREE.Mesh(new THREE.PlaneGeometry(100 * image.width / Math.max(image.height, 1), 100), new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide }));
        object.userData.objectUrl = url;
      } else {
        throw new Error('Format noch nicht unterstützt. Verfügbar: STL, 3MF, OBJ, GLB, GLTF, SVG, PNG, JPG und WEBP. STEP, IGES und DXF folgen.');
      }
      // File imports and OpenCascade previews share one viewport model slot.
      // Replacing either source always removes and disposes the previous object.
      replaceActiveModel(object);
      setStl(null);
      setStep(null);
      setThreeMf(null);
      setBuiltParams(null);
      setBuiltFigureJson(null);
      let bounds = new THREE.Box3().setFromObject(object);
      let size = bounds.getSize(new THREE.Vector3());
      if (targetFootprint && size.x > 0 && size.y > 0 && size.z > 0) {
        // GLB/GLTF models are Y-up: X = width, Z = length, Y = height.
        // Apply each requested dimension independently; this can change proportions.
        const scaleX = targetFootprint.width / size.x;
        const scaleY = targetFootprint.height / size.y;
        const scaleZ = targetFootprint.length / size.z;
        object.scale.set(object.scale.x * scaleX, object.scale.y * scaleY, object.scale.z * scaleZ);
        object.updateMatrixWorld(true);
        bounds = new THREE.Box3().setFromObject(object);
        size = bounds.getSize(new THREE.Vector3());
      }
      const center = bounds.getCenter(new THREE.Vector3());
      object.position.sub(center);
      const radius = Math.max(size.length() / 2, 10);
      if (cameraRef.current && controlsRef.current) {
        cameraRef.current.position.set(radius * 2.2, radius * 1.8, radius * 2.4);
        cameraRef.current.near = Math.max(radius / 100, 0.01);
        cameraRef.current.far = radius * 100;
        cameraRef.current.updateProjectionMatrix();
        controlsRef.current.target.set(0, 0, 0);
        controlsRef.current.update();
      }
      setImportStatus(`${file.name} importiert. Mesh-/Referenzimport, noch kein parametrischer B-Rep-Körper.`);
      setMessage(`Importiert: ${file.name}`);
    } catch (error) {
      setImportStatus(error instanceof Error ? error.message : 'Import fehlgeschlagen.');
    }
  };

  const waveSpeedRequest = async (payload: Record<string, unknown>) => {
    const raw = localStorage.getItem('anycube.auth.session.v1');
    if (!raw) throw new Error('Bitte zuerst bei Anycube anmelden.');
    const session = JSON.parse(raw) as { access_token?: string };
    if (!session.access_token) throw new Error('Keine gültige Anmeldung gefunden. Bitte neu anmelden.');
    const response = await fetch('https://wuvwqbkwwnzqoejkrlhl.supabase.co/functions/v1/wavespeed-3d', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: 'sb_publishable_yDwyd0E8cmUB6nm6g5vnqQ_2A-unDUS',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : typeof data.message === 'string' ? data.message : `WaveSpeed-Fehler (HTTP ${response.status})`);
    return data as { id?: string; prediction_id?: string; status?: string; error?: string; data?: { id?: string; prediction_id?: string; status?: string } };
  };

  const startWaveSpeed = async () => {
    if (!waveSpeedFile || waveSpeedBusy) return;
    if (waveSpeedFile.size > 8 * 1024 * 1024) {
      setWaveSpeedStatus('Bild zu groß. Bitte ein Bild unter 8 MB verwenden.');
      return;
    }
    setWaveSpeedBusy(true); setWaveSpeedStatus('Bild wird übertragen und 3D-Auftrag gestartet …'); setWaveSpeedDetails('');
    try {
      const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Bild konnte nicht gelesen werden.'));
        reader.onerror = () => reject(new Error('Bild konnte nicht gelesen werden.'));
        reader.readAsDataURL(waveSpeedFile);
      });
      const data = await waveSpeedRequest({ action: 'submit', image, resolution: '1024', texture_size: 2048, target_face_count: 200000, remove_background: true });
      const id = data.id || data.data?.id || data.prediction_id || data.data?.prediction_id || '';
      setWaveSpeedId(typeof id === 'string' ? id : '');
      setWaveSpeedDetails(JSON.stringify(data, null, 2));
      setWaveSpeedStatus(id ? 'Auftrag wurde angenommen. Die KI erstellt jetzt das 3D-Modell.' : 'Antwort erhalten. Bitte die Rückgabe prüfen; es wurde keine Auftrags-ID erkannt.');
    } catch (error) {
      setWaveSpeedStatus(error instanceof Error ? error.message : 'WaveSpeed-Aufruf fehlgeschlagen.');
    } finally { setWaveSpeedBusy(false); }
  };

  const checkWaveSpeedResult = async () => {
    if (!waveSpeedId || waveSpeedBusy) return;
    setWaveSpeedBusy(true); setWaveSpeedStatus('WaveSpeed-Auftrag wird geprüft …');
    try {
      // Poll until the prediction is complete, failed, or reaches the 15-minute safety limit.
      const started = Date.now();
      let result: any = null;
      while (Date.now() - started < 15 * 60 * 1000) {
        result = await waveSpeedRequest({ action: 'result', id: waveSpeedId }) as any;
        setWaveSpeedDetails(JSON.stringify(result, null, 2));
        const payload = result?.data ?? result;
        const state = String(payload?.status ?? result?.status ?? '').toLowerCase();
        if (['completed', 'succeeded', 'success', 'done'].includes(state)) break;
        if (['failed', 'error', 'cancelled', 'canceled'].includes(state)) {
          throw new Error(payload?.error || result?.error || `WaveSpeed-Auftrag fehlgeschlagen: ${state}`);
        }
        setWaveSpeedStatus(`3D-Modell wird erstellt (Status: ${state || 'in Bearbeitung'}). Nächste Prüfung in 5 Sekunden …`);
        await new Promise((resolve) => window.setTimeout(resolve, 5000));
      }
      if (!result || Date.now() - started >= 15 * 60 * 1000) {
        setWaveSpeedStatus('Die Erstellung dauert länger. Du kannst die Statusprüfung erneut starten.');
        return;
      }
      const payload = result?.data ?? result;
      const urls: string[] = [];
      const collect = (value: unknown, key = '') => {
        if (typeof value === 'string' && /^https:\/\//i.test(value) && /(output|url|glb|model|file)/i.test(key)) urls.push(value);
        else if (Array.isArray(value)) value.forEach((item) => collect(item, key));
        else if (value && typeof value === 'object') Object.entries(value as Record<string, unknown>).forEach(([childKey, child]) => collect(child, childKey));
      };
      collect(payload);
      const modelUrl = urls.find((url) => /\.glb(?:\?|$)/i.test(url)) ?? urls[0];
      if (!modelUrl) throw new Error('WaveSpeed meldet Fertigstellung, liefert aber keine erkennbare Modelldatei. Technische Antwort bitte prüfen.');
      setWaveSpeedStatus('Modell fertig. Datei wird heruntergeladen und in Anycube geöffnet …');
      const response = await fetch(modelUrl);
      if (!response.ok) throw new Error(`Modelldatei konnte nicht geladen werden (HTTP ${response.status}).`);
      const blob = await response.blob();
      const file = new File([blob], `anycube-wavespeed-${waveSpeedId}.glb`, { type: 'model/gltf-binary' });
      const localUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = localUrl; anchor.download = file.name; anchor.style.display = 'none';
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(localUrl), 60000);
      await importFile(file, { width: waveSpeedTargetWidth, length: waveSpeedTargetLength, height: waveSpeedTargetHeight });
      setWaveSpeedStatus(`Fertig: Modell importiert und auf ${waveSpeedTargetWidth} × ${waveSpeedTargetLength} × ${waveSpeedTargetHeight} mm (Breite × Länge × Höhe) skaliert. Für den 3D-Druck bitte anschließend Geometrie prüfen und als STL/3MF exportieren.`);
    } catch (error) {
      setWaveSpeedStatus(error instanceof Error ? error.message : 'Abfrage oder Download fehlgeschlagen.');
    } finally { setWaveSpeedBusy(false); }
  };

  const update = useCallback(<K extends keyof PrimitiveParameters,>(key: K, value: PrimitiveParameters[K]) => {
    setParams((current) => ({ ...current, [key]: value }));
  }, []);

  const addSketchPoint = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * 320;
    const py = ((event.clientY - rect.top) / rect.height) * 320;
    const x = Math.round(((px - 160) / 3) * 2) / 2;
    const y = Math.round(((160 - py) / 3) * 2) / 2;
    if (Math.abs(x) > 50 || Math.abs(y) > 50 || params.sketchPoints.length >= 80) return;
    const last = params.sketchPoints[params.sketchPoints.length - 1];
    if (last && Math.hypot(last[0] - x, last[1] - y) < 0.25) return;
    update('sketchPoints', [...params.sketchPoints, [x, y] as [number, number]]);
  };
  const updateSketchPoint = (index: number, axis: 0 | 1, value: number) => {
    if (!Number.isFinite(value) || value < -50 || value > 50) return;
    update('sketchPoints', params.sketchPoints.map((point, pointIndex) => {
      if (pointIndex !== index) return point;
      const next: [number, number] = [...point];
      next[axis] = value;
      return next;
    }));
  };
  const sketchSvgPoints = params.sketchPoints.map(([x, y]) => (160 + x * 3) + ',' + (160 - y * 3)).join(' ');

  const addHole = () => {
    if (params.holes.length >= 32) { setMessage('Maximal 32 Bohrungen pro Bauteil möglich.'); return; }
    const hole: HoleDefinition = { id: String(nextHoleId.current++), x: holeDraft.x, y: holeDraft.y, diameter: holeDraft.diameter, ...(holeDraft.depth === null ? {} : { depth: holeDraft.depth }) };
    update('holes', [...params.holes, hole]);
  };

  const updateHole = (id: string, key: 'x' | 'y' | 'diameter' | 'depth', value: number | null) => {
    update('holes', params.holes.map((hole) => {
      if (hole.id !== id) return hole;
      if (key === 'depth' && value === null) { const { depth: _depth, ...throughHole } = hole; return throughHole; }
      return { ...hole, [key]: value } as HoleDefinition;
    }));
  };

  const removeHole = (id: string) => update('holes', params.holes.filter((hole) => hole.id !== id));

  const applyThread = () => {
    if (threadMode === 'external') {
      const nominalDiameter = Number(threadSize.slice(1));
      update('diameter', nominalDiameter);
      update('thread', { mode: 'external', size: threadSize, z: threadDraft.z, depth: threadDraft.depth });
      update('edgeTreatment', 'none');
    } else {
      update('thread', { mode: 'internal', size: threadSize, x: threadDraft.x, y: threadDraft.y, z: threadDraft.z, depth: threadDraft.depth });
    }
  };

  const applySelectedEdgeLength = async () => {
    if (!selectedCadEdge || !client.current || status !== 'ready' || busy) return;
    if (params.kind !== 'box' || selectedCadEdge.curveType !== 'LINE') {
      setOperationError('Die direkte Maßänderung ist zunächst nur für gerade Kanten eines parametrischen Quaders verfügbar.');
      return;
    }
    const target = Number(edgeTargetLength);
    if (!Number.isFinite(target) || target <= 0 || target > 2000) {
      setOperationError('Bitte eine gültige Kantenlänge zwischen 0 und 2000 mm eingeben.');
      return;
    }
    const direction = selectedCadEdge.direction.map(Math.abs);
    const axis = direction[0] > 0.999 ? 'width' : direction[1] > 0.999 ? 'depth' : direction[2] > 0.999 ? 'height' : null;
    if (!axis) {
      setOperationError('Diese Kante verläuft nicht parallel zu X, Y oder Z. Eine direkte Maßänderung ist dafür noch nicht freigegeben.');
      return;
    }
    const next: PrimitiveParameters = { ...params, [axis]: target };
    setParams(next);
    setBusy(true);
    setOperationError(null);
    setMessage(`Quader wird mit neuer ${axis === 'width' ? 'X-Breite' : axis === 'depth' ? 'Y-Tiefe' : 'Z-Höhe'} neu berechnet …`);
    try {
      const result = await client.current.createPrimitive(structuredClone(next));
      if (result.type !== 'primitive-result') throw new Error(result.message);
      setStl(result.stl);
      setCadFaces(result.faces ?? []);
      setCadEdges(result.edges ?? []);
      setSelectedCadFace(null);
      setSelectedCadEdge(null);
      setStep(result.step);
      setThreeMf(result.threeMf);
      setBuiltParams(structuredClone(next));
      setBuiltFigureJson(null);
      setEdgeTargetLength('');
      setMessage(`Maß geändert: ${axis === 'width' ? 'Breite X' : axis === 'depth' ? 'Tiefe Y' : 'Höhe Z'} = ${target.toFixed(2)} mm. Modell neu berechnet.`);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      setOperationError(text);
      setMessage(text);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!client.current || status !== 'ready' || busy) return;
    setBusy(true);
    setOperationError(null);
    setMessage('OpenCascade berechnet den Volumenkörper …');
    try {
      const snapshot = structuredClone(params);
      const result = await client.current.createPrimitive(snapshot);
      if (result.type === 'primitive-result') {
        setStl(result.stl);
        setCadFaces(result.faces ?? []); setCadEdges(result.edges ?? []);
        setSelectedCadFace(null);
        setStep(result.step);
        setThreeMf(result.threeMf);
        setBuiltParams(snapshot);
        setBuiltFigureJson(null);
        setMessage(result.message);
      } else {
        setMessage(result.message);
        setOperationError(result.message);
      }
    } catch (error) {
      const errorText = error instanceof Error ? error.message : String(error);
      setMessage(errorText);
      setOperationError(errorText);
    } finally {
      setBusy(false);
    }
  };

  const createSpardose = async () => {
    if (!client.current || status !== 'ready' || busy || spardoseBusy) return;
    const nominalThread = Number(spardoseThread.slice(1));
    const pitchBySize: Record<ThreadSize, number> = { M3: 0.5, M4: 0.7, M5: 0.8, M6: 1, M8: 1.25, M10: 1.5, M12: 1.75 };
    const minimumThread = pitchBySize[spardoseThread] * 2;
    if (spardoseDiameter < nominalThread + spardoseWall * 2 + 4) {
      setSpardoseStatus('Der Dosen-Durchmesser ist für dieses Gewinde und die Wandstärke zu klein.');
      return;
    }
    if (spardoseHeight <= spardoseBottom + spardoseThreadDepth + 5 || spardoseThreadDepth < minimumThread) {
      setSpardoseStatus(`Bitte Höhe und Gewindetiefe prüfen. Gewindetiefe mindestens ${minimumThread.toFixed(2)} mm.`);
      return;
    }
    setSpardoseBusy(true);
    setOperationError(null);
    setSpardoseStatus('Dosenkörper wird als Hohlkörper mit Gewindehals berechnet …');
    try {
      const body: PrimitiveParameters = {
        kind: 'cylinder', width: spardoseDiameter, depth: spardoseDiameter, height: spardoseHeight, diameter: spardoseDiameter,
        edgeTreatment: 'none', edgeAmount: 1, holes: [],
        thread: { mode: 'internal', size: spardoseThread, x: 0, y: 0, z: spardoseHeight - spardoseThreadDepth, depth: spardoseThreadDepth },
        hollow: { wallThickness: spardoseWall, bottomThickness: spardoseBottom, openTop: true },
        sketchPoints: [], booleanOperation: null,
      };
      const bodyResult = await client.current.createPrimitive(body);
      if (bodyResult.type !== 'primitive-result') throw new Error(bodyResult.message);
      setSpardoseStatus('Dosenkörper fertig. Passender Schraubdeckel wird berechnet …');
      const lid: PrimitiveParameters = {
        kind: 'cylinder', width: nominalThread, depth: nominalThread, height: spardoseThreadDepth, diameter: nominalThread,
        edgeTreatment: 'none', edgeAmount: 1, holes: [],
        thread: { mode: 'external', size: spardoseThread, z: 0, depth: spardoseThreadDepth },
        hollow: null, sketchPoints: [],
        booleanOperation: { operation: 'union', kind: 'cylinder', width: spardoseDiameter, depth: spardoseDiameter, height: 3, diameter: spardoseDiameter, x: 0, y: 0, z: spardoseThreadDepth },
      };
      const lidResult = await client.current.createPrimitive(lid);
      if (lidResult.type !== 'primitive-result') throw new Error(lidResult.message);
      setStl(bodyResult.stl);
      setStep(bodyResult.step);
      setThreeMf(bodyResult.threeMf);
      setBuiltParams(body);
      setParams(body);
      setBuiltFigureJson(null);
      setCadFaces(bodyResult.faces ?? []);
      setCadEdges(bodyResult.edges ?? []);
      setSpardoseLidStl(lidResult.stl);
      setSpardoseLidStep(lidResult.step);
      setSpardoseLid3mf(lidResult.threeMf);
      setSpardoseStatus(`Fertig: Dosenkörper Ø ${spardoseDiameter} × ${spardoseHeight} mm und separater Deckel mit ${spardoseThread}-Gewinde berechnet. Beide Teile sind einzeln exportierbar.`);
      setMessage('Spardose mit separatem Schraubdeckel berechnet. Bitte Gewindepassung vor dem Seriendruck mit einem Teststück prüfen.');
    } catch (error) {
      const errorText = error instanceof Error ? error.message : String(error);
      setSpardoseStatus('Fehler: ' + errorText);
      setOperationError(errorText);
    } finally {
      setSpardoseBusy(false);
    }
  };

  const download = (data: ArrayBuffer | null, extension: 'stl' | 'step' | '3mf', fileBase?: string) => {
    if (!data) return;
    const mime = extension === 'stl' ? 'model/stl' : extension === 'step' ? 'application/step' : 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml';
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${fileBase ?? `anycube-${params.kind}`}.${extension}`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const [aiDescription, setAiDescription] = useState('');
  const [referenceImage, setReferenceImage] = useState<File | null>(null);
  const [imageCadBusy, setImageCadBusy] = useState(false);
  const [aiNotice, setAiNotice] = useState('');
  const [aiCadBusy, setAiCadBusy] = useState(false);
  const [cadCode, setCadCode] = useState('');
  const [cadCodeName, setCadCodeName] = useState('Anycube CAD Modell');
  const [cadCodeBusy, setCadCodeBusy] = useState(false);
  const [cadCodeStatus, setCadCodeStatus] = useState('Noch kein CAD-Code erzeugt.');
  const [cadCodeNotes, setCadCodeNotes] = useState<string[]>([]);
  const [cadQueryStatus, setCadQueryStatus] = useState('CadQuery noch nicht getestet.');
  const [cadQueryBusy, setCadQueryBusy] = useState(false);
  const [cadQueryCode, setCadQueryCode] = useState('');
  const [cadQueryModelInfo, setCadQueryModelInfo] = useState('');
  const [stagedCadBusy, setStagedCadBusy] = useState(false);
  const [stagedCadPlan, setStagedCadPlan] = useState<any>(null);
  const [stagedCadLog, setStagedCadLog] = useState<string[]>([]);
  const [stagedCadIndex, setStagedCadIndex] = useState(0);
  const [aiEditInstruction, setAiEditInstruction] = useState('');



  const buildCurrentPrimitiveWithCadQuery = async () => {
    if (cadQueryBusy) return;
    if (params.kind === 'extrusion') {
      setCadQueryStatus('CadQuery unterstützt in diesem ersten Verbindungsschritt noch keine Skizzen-Extrusion. Bitte Quader, Zylinder oder Kugel auswählen.');
      return;
    }
    setCadQueryBusy(true);
    setCadQueryStatus('CadQuery berechnet das aktuelle Grundmodell …');
    try {
      const dimensions: [number, number, number] = params.kind === 'sphere'
        ? [params.diameter, params.diameter, params.diameter]
        : params.kind === 'cylinder'
          ? [params.diameter, params.diameter, params.height]
          : [params.width, params.depth, params.height];
      const [a, b, h] = dimensions;
      const script = params.kind === 'box'
        ? `import cadquery as cq\\n\\n# Maße in mm\\nwidth, depth, height = ${a}, ${b}, ${h}\\nresult = cq.Workplane("XY").box(width, depth, height, centered=(True, True, False))\\n\\n# Export\\ncq.exporters.export(result, "anycube.stl")\\ncq.exporters.export(result, "anycube.step")`
        : params.kind === 'cylinder'
          ? `import cadquery as cq\\n\\n# Maße in mm\\ndiameter, height = ${a}, ${h}\\nresult = cq.Workplane("XY").cylinder(height, diameter / 2, centered=(True, True, False))\\n\\n# Export\\ncq.exporters.export(result, "anycube.stl")\\ncq.exporters.export(result, "anycube.step")`
          : `import cadquery as cq\\n\\n# Maße in mm\\ndiameter = ${a}\\nresult = cq.Workplane("XY").sphere(diameter / 2)\\n\\n# Export\\ncq.exporters.export(result, "anycube.stl")\\ncq.exporters.export(result, "anycube.step")`;
      setCadQueryCode(script);
      setCadQueryModelInfo(`${names[params.kind]} · ${dimensions.join(' × ')} mm · STL und STEP`);
      const response = await fetch(CADQUERY_URL + '/model', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Anycube ' + params.kind, units: 'mm', features: [{ id: 'main-body', kind: params.kind, dimensions, position: [0, 0, 0] }] }),
      });
      const result = await response.json().catch(() => ({})) as any;
      if (!response.ok) throw new Error(result.detail || 'CadQuery-Server HTTP ' + response.status);
      const decode = (encoded: string) => { const binary = atob(encoded); const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i); return bytes.buffer; };
      if (typeof result.stl_base64 !== 'string' || typeof result.step_base64 !== 'string') throw new Error('CadQuery hat keine vollständigen STL-/STEP-Daten geliefert.');
      setStl(decode(result.stl_base64)); setStep(decode(result.step_base64)); setThreeMf(null);
      setBuiltParams(null); setBuiltFigureJson(null);
      setCadQueryStatus('Erfolgreich: CadQuery hat das Grundmodell berechnet. STL und STEP sind bereit.');
      setMessage('CadQuery-Modell erfolgreich erstellt.');
      setAiNotice('CadQuery-Modell erstellt. Geometrie in der 3D-Vorschau prüfen.');
    } catch (error) { setCadQueryStatus(error instanceof Error ? error.message : 'CadQuery-Berechnung fehlgeschlagen.'); }
    finally { setCadQueryBusy(false); }
  };



  const generateStagedCadFromImage = async () => {
    if (!referenceImage || imageCadBusy || stagedCadBusy) return;
    if (referenceImage.size > 7 * 1024 * 1024) { setAiNotice('Bitte ein Bild unter 7 MB verwenden.'); return; }
    if (!['image/png','image/jpeg','image/webp'].includes(referenceImage.type)) { setAiNotice('Bitte PNG, JPG oder WEBP auswählen.'); return; }
    setImageCadBusy(true); setStagedCadBusy(true); setStagedCadIndex(0); setStagedCadLog([]); setStagedCadPlan(null); setCadQueryCode('');
    let lastFailure = '';
    try {
      const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Bild konnte nicht gelesen werden.'));
        reader.onerror = () => reject(new Error('Bild konnte nicht gelesen werden.'));
        reader.readAsDataURL(referenceImage);
      });
      const decode = (encoded: string) => { const binary = atob(encoded); const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i); return bytes.buffer; };
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        setStagedCadIndex(0); setStagedCadLog([]);
        setCadQueryStatus(attempt === 1
          ? 'WaveSpeed analysiert das Referenzbild und leitet eine parametrische Konstruktion ab …'
          : 'WaveSpeed korrigiert den Bild-CAD-Plan anhand des CadQuery-Fehlers (Versuch 2/2) …');
        const repairContext = lastFailure
          ? '\n\nAUTOMATISCHE KORREKTUR: Der vorherige Bild-CAD-Plan konnte nicht gebaut werden. Fehler: ' + lastFailure + '. Erzeuge einen neuen vollständigen parametrischen Plan. Prüfe Maße, Positionen, Überschneidungen und Boolesche Operationsreihenfolge. Gib nur den Plan zurück.'
          : '';
        const generated = await waveSpeedRequest({
          action: 'generate-cad-plan-image',
          image,
          description: aiDescription.trim() + repairContext,
        }) as any;
        const validation = validateCadPlan(generated?.plan);
        if (!validation.valid) {
          lastFailure = 'Bild-CAD-Plan abgelehnt: ' + validation.errors.join(' ');
          if (attempt < maxAttempts) continue;
          throw new Error(lastFailure);
        }
        const plan = validation.plan;
        setStagedCadPlan(plan);
        setAiNotice('Bildanalyse abgeschlossen. ' + plan.features.length + ' parametrische Konstruktionsschritte werden berechnet.');
        const built: any[] = []; const log: string[] = [];
        try {
          for (let index = 0; index < plan.features.length; index += 1) {
            const feature = plan.features[index]; built.push(feature); setStagedCadIndex(index + 1);
            setCadQueryStatus('CadQuery berechnet Bild-Konstruktionsschritt ' + (index + 1) + '/' + plan.features.length + ': ' + feature.name + ' …');
            const response = await fetch(CADQUERY_URL + '/model', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: plan.name, units: 'mm', features: built }) });
            const result = await response.json().catch(() => ({})) as any;
            if (!response.ok) throw new Error('Schritt ' + (index + 1) + ' (' + feature.name + '): ' + (result.detail || 'CadQuery HTTP ' + response.status));
            if (result.valid !== true || typeof result.stl_base64 !== 'string' || typeof result.step_base64 !== 'string' || typeof result.three_mf_base64 !== 'string') throw new Error('CadQuery hat keine vollständigen STL-/STEP-/3MF-Daten geliefert.');
            setStl(decode(result.stl_base64)); setStep(decode(result.step_base64)); setThreeMf(decode(result.three_mf_base64));
            setBuiltParams(null); setBuiltFigureJson(null);
            if (typeof result.cadquery_code === 'string') setCadQueryCode(result.cadquery_code);
            const line = '✓ Bildschritt ' + (index + 1) + '/' + plan.features.length + ': ' + feature.name + ' — ' + (feature.stage_note || 'Geometrie geprüft');
            log.push(line); setStagedCadLog([...log]); setCadQueryModelInfo(plan.name + ' · ' + (index + 1) + '/' + plan.features.length + ' Bild-CAD-Schritte · CadQuery');
          }
          setCadQueryStatus('Bildkonstruktion abgeschlossen: ' + plan.features.length + ' Schritte berechnet. Bitte Details und Druckbarkeit prüfen.');
          setMessage('Das Bild wurde in parametrische CAD-Features übersetzt und stufenweise berechnet.');
          setAiNotice('Bild-CAD-Modell erstellt. Maße und Konturen müssen mit der Vorlage verglichen werden.');
          return;
        } catch (error) {
          lastFailure = error instanceof Error ? error.message : String(error);
          setStagedCadLog((current) => [...current, '✕ Bild-CAD-Versuch ' + attempt + ' fehlgeschlagen: ' + lastFailure]);
          if (attempt === maxAttempts) throw new Error('Bild-CAD nach ' + maxAttempts + ' Versuchen fehlgeschlagen. Letzter Fehler: ' + lastFailure);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Bild-CAD-Erstellung fehlgeschlagen.';
      setCadQueryStatus(message); setAiNotice(message);
    } finally { setImageCadBusy(false); setStagedCadBusy(false); }
  };

  const generateStagedCad = async () => {
    if (!aiDescription.trim() || stagedCadBusy || cadQueryBusy) return;
    const maxAttempts = 3;
    let lastFailure = '';
    setStagedCadBusy(true); setStagedCadIndex(0); setStagedCadLog([]); setStagedCadPlan(null); setCadQueryCode('');
    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        setStagedCadIndex(0); setStagedCadLog([]);
        setCadQueryStatus(attempt === 1
          ? 'KI plant die Konstruktion …'
          : 'KI überarbeitet den fehlgeschlagenen Konstruktionsplan (Versuch ' + attempt + '/' + maxAttempts + ') …');
        const repairContext = lastFailure
          ? '\n\nAUTOMATISCHE KORREKTUR: Der vorherige CAD-Plan ist fehlgeschlagen. Erzeuge einen vollständig korrigierten Plan. Fehler: ' + lastFailure + '. Prüfe besonders Überschneidungen, Maße, Positionen, Operationsreihenfolge und gültige Geometrie. Gib nur einen neuen vollständigen Plan zurück.'
          : '';
        const generated = await waveSpeedRequest({
          action: 'generate-cad-plan',
          description: aiDescription.trim() + repairContext,
        }) as any;
        const validation = validateCadPlan(generated?.plan);
        if (!validation.valid) {
          lastFailure = 'KI-Plan abgelehnt: ' + validation.errors.join(' ');
          if (attempt < maxAttempts) continue;
          throw new Error(lastFailure);
        }
        const plan = validation.plan;
        setStagedCadPlan(plan);
        const decode = (encoded: string) => {
          const binary = atob(encoded); const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          return bytes.buffer;
        };
        const built: any[] = []; const log: string[] = [];
        try {
          for (let index = 0; index < plan.features.length; index += 1) {
            const feature = plan.features[index];
            built.push(feature); setStagedCadIndex(index + 1);
            setCadQueryStatus('CadQuery prüft Schritt ' + (index + 1) + '/' + plan.features.length + ': ' + feature.name + ' …');
            const response = await fetch(CADQUERY_URL + '/model', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: plan.name || 'Anycube CAD Modell', units: 'mm', features: built }),
            });
            const result = await response.json().catch(() => ({})) as any;
            if (!response.ok) throw new Error('Schritt ' + (index + 1) + ' (' + feature.name + '): ' + (result.detail || 'CadQuery HTTP ' + response.status));
            if (result.valid !== true || typeof result.stl_base64 !== 'string'
              || typeof result.step_base64 !== 'string' || typeof result.three_mf_base64 !== 'string') {
              throw new Error('CadQuery hat in Schritt ' + (index + 1) + ' keine vollständigen, geprüften Exportdaten geliefert.');
            }
            setStl(decode(result.stl_base64)); setStep(decode(result.step_base64)); setThreeMf(decode(result.three_mf_base64));
            setBuiltParams(null); setBuiltFigureJson(null);
            if (typeof result.cadquery_code === 'string') setCadQueryCode(result.cadquery_code);
            const line = '✓ Schritt ' + (index + 1) + '/' + plan.features.length + ': ' + feature.name + ' — ' + (feature.stage_note || 'CadQuery-Geometrie gültig');
            log.push(line); setStagedCadLog([...log]);
            setCadQueryModelInfo((plan.name || 'Anycube CAD Modell') + ' · ' + (index + 1) + '/' + plan.features.length + ' Konstruktionsschritte · CadQuery');
          }
          setCadQueryStatus('Fertig: ' + plan.features.length + ' CAD-Schritte berechnet und auf gültige Geometrie geprüft.');
          setMessage('Anycube hat den CAD-Plan aufgebaut und jeden Zwischenstand durch CadQuery prüfen lassen.');
          setAiNotice('Konstruktion abgeschlossen. Bitte die 3D-Vorschau kontrollieren; STL, STEP und 3MF sind bereit.');
          return;
        } catch (error) {
          lastFailure = error instanceof Error ? error.message : String(error);
          setStagedCadLog((current) => [...current, '✕ Versuch ' + attempt + ' fehlgeschlagen: ' + lastFailure]);
          if (attempt === maxAttempts) throw new Error('Nach ' + maxAttempts + ' Versuchen kein gültiges Modell. Letzter Fehler: ' + lastFailure);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Schrittweise CAD-Konstruktion fehlgeschlagen.';
      setCadQueryStatus(message); setAiNotice(message);
    } finally { setStagedCadBusy(false); }
  };

  const editExistingCadModel = async () => {
    if (!stagedCadPlan || !aiEditInstruction.trim() || stagedCadBusy || cadQueryBusy) return;
    setStagedCadBusy(true); setStagedCadIndex(0); setStagedCadLog([]);
    let lastFailure = '';
    try {
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          setCadQueryStatus(attempt === 1 ? 'KI analysiert das bestehende parametrische Modell und plant nur die gewünschte Änderung …' : 'KI korrigiert den Änderungsplan anhand des CadQuery-Fehlers …');
          const context = [
            'Du bearbeitest ein EXISTIERENDES parametrisches CadQuery-Modell. Ändere es gezielt entsprechend der Änderungsanweisung und erhalte alle nicht betroffenen Bauteile, Maße und Positionen.',
            'Gib ausschließlich ein vollständiges JSON-Objekt mit name und features im bekannten Anycube-CAD-Planformat zurück. Keine Erklärung und kein Markdown.',
            'BESTEHENDER PLAN: ' + JSON.stringify(stagedCadPlan),
            'ÄNDERUNGSANWEISUNG: ' + aiEditInstruction.trim(),
            lastFailure ? 'LETZTER FEHLER: ' + lastFailure + '. Korrigiere den Plan, ohne die gewünschte Änderung zu verlieren.' : '',
            'Maße in mm. Erlaubte Formen: box, cylinder, sphere, cone, torus, extruded_profile. Operationen: separate, add, union, cut, intersect.'
          ].filter(Boolean).join('\n\n');
          const generated = await waveSpeedRequest({ action: 'generate-cad-plan', description: context }) as any;
          const validation = validateCadPlan(generated?.plan);
          if (!validation.valid) throw new Error('Änderungsplan abgelehnt: ' + validation.errors.join(' '));
          const plan = validation.plan;
          let finalResult: any = null;
          const built: any[] = [];
          for (let index = 0; index < plan.features.length; index += 1) {
            const feature = plan.features[index]; built.push(feature); setStagedCadIndex(index + 1);
            setCadQueryStatus('CadQuery prüft geändertes Modell: Schritt ' + (index + 1) + '/' + plan.features.length + ' – ' + feature.name + ' …');
            const response = await fetch(CADQUERY_URL + '/model', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: plan.name, units: 'mm', features: built }) });
            const result = await response.json().catch(() => ({})) as any;
            if (!response.ok) throw new Error('Schritt ' + (index + 1) + ' (' + feature.name + '): ' + (result.detail || 'CadQuery HTTP ' + response.status));
            if (result.valid !== true || typeof result.stl_base64 !== 'string' || typeof result.step_base64 !== 'string' || typeof result.three_mf_base64 !== 'string') throw new Error('CadQuery lieferte keine vollständigen Exportdaten.');
            finalResult = result;
          }
          if (!finalResult) throw new Error('Der Änderungsplan enthält keine berechenbaren Features.');
          const decode = (encoded: string) => { const binary = atob(encoded); const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i); return bytes.buffer; };
          setStagedCadPlan(plan);
          setStl(decode(finalResult.stl_base64)); setStep(decode(finalResult.step_base64)); setThreeMf(decode(finalResult.three_mf_base64));
          setCadQueryCode(typeof finalResult.cadquery_code === 'string' ? finalResult.cadquery_code : '');
          setBuiltParams(null); setBuiltFigureJson(null);
          setCadQueryModelInfo(plan.name + ' · ' + plan.features.length + ' Features · bearbeitet mit CadQuery');
          setCadQueryStatus('Änderung übernommen. Das vollständige Modell wurde neu berechnet und geprüft.');
          setAiNotice('Bestehendes Modell gezielt geändert. Exportdateien wurden aktualisiert.');
          setMessage('Parametrisches Modell geändert und neu berechnet.');
          setAiEditInstruction('');
          setStagedCadLog(['✓ Geändertes Modell mit ' + plan.features.length + ' Features erfolgreich geprüft.']);
          return;
        } catch (error) {
          lastFailure = error instanceof Error ? error.message : String(error);
          setStagedCadLog((current) => [...current, '✕ Änderungsversuch ' + attempt + ' fehlgeschlagen: ' + lastFailure]);
          if (attempt === maxAttempts) throw new Error('Modelländerung nach ' + maxAttempts + ' Versuchen fehlgeschlagen. Letzter Fehler: ' + lastFailure);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Modelländerung fehlgeschlagen.';
      setCadQueryStatus(message); setAiNotice(message);
    } finally { setStagedCadBusy(false); }
  };
  const generateAiCad = async () => {
    if (!aiDescription.trim() || aiCadBusy) return;
    setAiCadBusy(true);
    setAiNotice('WaveSpeed KI analysiert die Konstruktion und erstellt parametrische CAD-Daten …');
    try {
      const response = await waveSpeedRequest({
        action: 'generate-cad',
        description: aiDescription.trim(),
        model: 'deepseek/deepseek-v4-flash',
      }) as any;
      const validation = validateFigureCadDocument(response?.document);
      if (!validation.valid) throw new Error('Die KI-Antwort hat die CAD-Prüfung nicht bestanden: ' + validation.errors.slice(0, 5).join(' '));
      const nextJson = JSON.stringify(validation.document, null, 2);
      setFigureJson(nextJson);
      setBuiltFigureJson(null);
      setAiNotice('CAD-Auftrag erstellt und strukturell geprüft. ' + validation.document.parts.length + ' Bauteile. Jetzt kannst du das Modell im 3D-Kern aufbauen.');
      setMessage('KI CAD by Dittert: parametrischer CAD-Auftrag übernommen.');
    } catch (error) {
      setAiNotice(error instanceof Error ? error.message : 'Die KI-CAD-Erstellung ist fehlgeschlagen.');
    } finally { setAiCadBusy(false); }
  };


  const generateCadCode = async () => {
    if (!aiDescription.trim() || cadCodeBusy) return;
    setCadCodeBusy(true);
    setCadCodeStatus('WaveSpeed erstellt Build123d-Python-Code …');
    try {
      const response = await waveSpeedRequest({ action: 'generate-cad-code', description: aiDescription.trim() }) as any;
      if (typeof response?.code !== 'string' || !response.code.trim()) throw new Error('Die KI hat keinen ausführbaren CAD-Code geliefert.');
      setCadCode(response.code);
      setCadCodeName(typeof response.name === 'string' ? response.name : 'Anycube CAD Modell');
      setCadCodeNotes(Array.isArray(response.notes) ? response.notes.filter((item: unknown): item is string => typeof item === 'string').slice(0, 12) : []);
      setCadCodeStatus('CAD-Code erzeugt. Vor der Ausführung wird er serverseitig auf erlaubte Python- und CAD-Befehle geprüft.');
    } catch (error) {
      setCadCodeStatus(error instanceof Error ? error.message : 'CAD-Code konnte nicht erzeugt werden.');
    } finally { setCadCodeBusy(false); }
  };

  const executeCadCode = async () => {
    if (!cadCode.trim() || cadCodeBusy) return;
    setCadCodeBusy(true);
    setCadCodeStatus('CAD-Code wird geprüft und mit Build123d berechnet …');
    try {
      const response = await fetch(BUILD123D_URL + '/code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: cadCodeName, code: cadCode }),
      });
      const result = await response.json().catch(() => ({})) as any;
      if (!response.ok) throw new Error(result.detail || result.error || ('CAD-Server HTTP ' + response.status));
      const decode = (encoded: string) => {
        const binary = atob(encoded); const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return bytes.buffer;
      };
      setStl(decode(result.stl_base64));
      setStep(decode(result.step_base64));
      setThreeMf(null);
      setBuiltParams(null);
      setBuiltFigureJson(null);
      setCadCodeStatus('Erfolgreich: Build123d hat den CAD-Code ausgeführt. STL und STEP sind bereit.');
      setMessage('KI-CAD-Code erfolgreich ausgeführt.');
      setAiNotice('Code-Modell erstellt. Bitte Geometrie in der 3D-Vorschau kontrollieren.');
    } catch (error) {
      setCadCodeStatus(error instanceof Error ? error.message : 'CAD-Code-Ausführung fehlgeschlagen.');
    } finally { setCadCodeBusy(false); }
  };

  const buildFigurePrompt = () => {
    const prompt = `Du bist der Anycube Figuren-CAD-Konstrukteur. Erzeuge aus meiner Beschreibung eine maßhaltige, mehrteilige 3D-Figur. Gib ausschließlich ein JSON-Objekt nach diesem Schema zurück:
{
  "schema": "anycube.figure",
  "version": 1,
  "name": "Figurenname",
  "units": "mm",
  "targetHeight": 120,
  "parts": [
    {
      "id": "body",
      "name": "Körper",
      "kind": "cylinder",
      "dimensions": { "diameter": 28, "height": 55 },
      "position": { "x": 0, "y": 0, "z": 0 },
      "rotation": { "x": 0, "y": 0, "z": 0 },
      "parentId": null,
      "assembly": "union"
    }
  ]
}
Regeln: Maße und Positionen in mm. Erlaubte Grundformen sind box, cylinder und sphere. Quader brauchen width/depth/height, Zylinder diameter/height, Kugeln diameter. Jede Komponente erhält eindeutige id, name, position, rotation, parentId (ID oder null) und assembly (union oder separate). Drehungen in Grad. Alle Positionen sind relativ zum Figurenursprung; Elternteile dienen nur der logischen Zuordnung. Maximal 100 Teile. Die Figur soll druckbar konstruiert sein: Teile ausreichend dick, keine unrealistischen dünnen Verbindungen. Verwende einfache Volumenkörper, keine Meshes. Erfinde keine kritischen Maße; frage bei fehlenden Angaben nach. Beschreibung:
${aiDescription}`;
    void navigator.clipboard.writeText(prompt).then(() => setAiNotice('Figuren-CAD-Prompt kopiert. In ChatGPT einfügen und bei Bedarf ein Referenzbild mitsenden.')).catch(() => setAiNotice('Kopieren nicht möglich. Prompt bitte manuell kopieren.'));
  };

  const readAssemblyDocument = (): FigureCadDocument | null => {
    try {
      const parsed: unknown = JSON.parse(figureJson.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, ''));
      const result = validateFigureCadDocument(parsed);
      return result.valid ? result.document : null;
    } catch { return null; }
  };

  const addAssemblyPart = () => {
    const current = readAssemblyDocument();
    if (!current) { setAiNotice('Bitte zuerst ein gültiges Baugruppen-JSON laden oder eine Vorlage erzeugen.'); return; }
    if (current.parts.length >= 100) { setAiNotice('Maximal 100 Bauteile pro Baugruppe.'); return; }
    const baseId = assemblyPartName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'teil';
    let id = baseId, suffix = 2;
    while (current.parts.some((part) => part.id === id)) id = baseId + '-' + suffix++;
    const dimensions = assemblyPartKind === 'box' ? { width: assemblyPartWidth, depth: assemblyPartDepth, height: assemblyPartHeight } :
      assemblyPartKind === 'cylinder' ? { diameter: assemblyPartWidth, height: assemblyPartHeight } : { diameter: assemblyPartWidth };
    const part: FigurePart = { id, name: assemblyPartName.trim() || 'Neues Bauteil', kind: assemblyPartKind, dimensions,
      position: { x: assemblyPartX, y: assemblyPartY, z: assemblyPartZ }, rotation: { x: 0, y: 0, z: 0 }, parentId: null,
      thread: assemblyThreadEnabled && assemblyPartKind === 'cylinder' ? { mode: assemblyThreadMode, size: assemblyThreadSize, depth: assemblyThreadDepth, startZ: assemblyThreadStart, clearance: assemblyThreadClearance } : null,
      assembly: assemblyPartMode };
    setFigureJson(JSON.stringify({ ...current, parts: [...current.parts, part] }, null, 2));
    setAiNotice('Bauteil „' + part.name + '“ hinzugefügt. Baugruppe anschließend neu berechnen.');
  };
  const removeAssemblyPart = (partId: string) => {
    const current = readAssemblyDocument();
    if (!current) return;
    const remaining = current.parts.filter((part) => part.id !== partId).map((part) => part.parentId === partId ? { ...part, parentId: null } : part);
    setFigureJson(JSON.stringify({ ...current, parts: remaining }, null, 2));
    setAiNotice('Bauteil entfernt. Verknüpfte Unterteile wurden auf Hauptebene gesetzt.');
  };

  const createFigure = async (jsonInput = figureJson) => {
    if (!client.current || status !== 'ready' || busy) return;
    try {
      const normalized = jsonInput.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '');
      const parsed: unknown = JSON.parse(normalized);
      const validation = validateFigureCadDocument(parsed);
      if (!validation.valid) throw new Error(validation.errors.join(' '));
      setBusy(true);
      setOperationError(null);
      setMessage('OpenCascade setzt die Einzelteile zur Figur zusammen …');
      const snapshot: FigureCadDocument = structuredClone(validation.document);
      const result = await client.current.createFigure(snapshot);
      if (result.type !== 'primitive-result') throw new Error(result.message);
      setStl(result.stl);
      setCadFaces(result.faces ?? []); setCadEdges(result.edges ?? []);
      setSelectedCadFace(null);
      setStep(result.step);
      setThreeMf(result.threeMf);
      setBuiltParams(null);
      setBuiltFigureJson(jsonInput);
      setMessage(result.message);
      setAiNotice('Figur erfolgreich berechnet. STL, STEP und 3MF sind verfügbar.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setOperationError(message);
      setMessage(message);
      setAiNotice(message);
    } finally {
      setBusy(false);
    }
  };


  const testBuild123dConnection = async () => {
    try {
      if (!BUILD123D_URL) throw new Error('Die feste Render-Server-Adresse ist nicht konfiguriert.');
      setBuild123dStatus('Verbindung wird geprüft …');
      const response = await fetch(BUILD123D_URL + '/health');
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const result = await response.json() as { status?: string; engine?: string; version?: string };
      if (result.status !== 'ok' || result.engine !== 'build123d') throw new Error('Unerwartete Serverantwort.');
      setBuild123dStatus('Verbunden: ' + result.engine + ' ' + (result.version ?? ''));
    } catch (error) { setBuild123dStatus('Verbindung fehlgeschlagen: ' + (error instanceof Error ? error.message : String(error))); }
  };

  const buildConstructionTemplate = async () => {
    const c = construction;
    const parts: FigureCadDocument['parts'] = [];
    const addBox = (id: string, name: string, width: number, depth: number, height: number, x: number, y: number, z: number, rotation = { x: 0, y: 0, z: 0 }, assembly: 'union' | 'separate' = 'union') => {
      parts.push({ id, name, kind: 'box', dimensions: { width, depth, height }, position: { x, y, z }, rotation, parentId: null, assembly });
    };
    const addCylinder = (id: string, name: string, diameter: number, height: number, x: number, y: number, z: number, rotation = { x: 0, y: 0, z: 0 }, assembly: 'union' | 'separate' = 'union') => {
      parts.push({ id, name, kind: 'cylinder', dimensions: { diameter, height }, position: { x, y, z }, rotation, parentId: null, assembly });
    };
    let name = '';
    if (constructionType === 'angle') {
      name = 'Verstellbarer Montagewinkel';
      const rad = (c.angle - 90) * Math.PI / 180;
      const armX = -c.length / 2 + c.thickness / 2;
      const armZ = c.thickness / 2 + c.height / 2;
      addBox('base', 'Grundschenkel', c.length, c.width, c.thickness, 0, 0, 0);
      addBox('arm', 'Winkelschenkel', c.thickness, c.width, c.height, armX, 0, armZ - c.thickness * 0.15, { x: 0, y: -rad * 180 / Math.PI, z: 0 });
    } else if (constructionType === 'knob') {
      name = 'Griffknauf mit Befestigungszapfen';
      addCylinder('shaft', 'Befestigungszapfen', Math.max(4, c.thickness * 1.5), c.height, 0, 0, 0);
      addCylinder('knob', 'Griffknauf', c.diameter, Math.max(8, c.thickness * 2), 0, 0, c.height / 2 + c.thickness);
    } else if (constructionType === 'grip') {
      name = 'Bügelgriff / Handtuchhalter';
      const plate = Math.max(5, c.thickness);
      addBox('mount-left', 'Wandbefestigung links', c.diameter, plate, c.height, -c.spacing / 2, 0, 0);
      addBox('mount-right', 'Wandbefestigung rechts', c.diameter, plate, c.height, c.spacing / 2, 0, 0);
      addBox('standoff-left', 'Ausleger links', plate, c.width, plate, -c.spacing / 2, plate / 2 + c.width / 2, 0);
      addBox('standoff-right', 'Ausleger rechts', plate, c.width, plate, c.spacing / 2, plate / 2 + c.width / 2, 0);
      addCylinder('bar', 'Griffstange', Math.max(6, c.thickness * 2), c.length, 0, plate + c.width, 0, { x: 0, y: 90, z: 0 });
      addCylinder('cap-left', 'Endkappe links', c.diameter * 0.8, plate * 2, -c.length / 2, plate + c.width, 0, { x: 0, y: 90, z: 0 });
      addCylinder('cap-right', 'Endkappe rechts', c.diameter * 0.8, plate * 2, c.length / 2, plate + c.width, 0, { x: 0, y: 90, z: 0 });
    } else if (constructionType === 'clamp') {
      name = 'U-Klemme mit Klemmspindel';
      addBox('back', 'Klemmenrücken', c.length, c.width, c.thickness, 0, 0, -c.height / 2);
      addBox('jaw-left', 'Klemmbacke links', c.thickness, c.width, c.height, -(c.gap + c.thickness) / 2, 0, 0);
      addBox('jaw-right', 'Klemmbacke rechts', c.thickness, c.width, c.height, (c.gap + c.thickness) / 2, 0, 0);
      addCylinder('screw', 'Klemmspindel', Math.max(5, c.thickness), c.gap, 0, 0, c.height / 2, { x: 0, y: 90, z: 0 });
      addCylinder('handle', 'Spindelgriff', Math.max(5, c.thickness), c.width * 1.4, 0, 0, c.height / 2, { x: 90, y: 0, z: 0 }, 'separate');
    } else {
      name = 'Wandhalter für Handtuchhalter';
      addBox('wall', 'Wandplatte', c.length, c.thickness, c.height, 0, 0, 0);
      addCylinder('arm', 'Ausleger', c.diameter, c.width, 0, c.thickness / 2 + c.width / 2, 0, { x: 90, y: 0, z: 0 });
      addCylinder('stop', 'Endknauf', c.diameter * 1.5, c.thickness * 2, 0, c.thickness / 2 + c.width, 0, { x: 90, y: 0, z: 0 });
    }
    const document: FigureCadDocument = { schema: 'anycube.figure', version: 1, name, units: 'mm', targetHeight: Math.max(c.height, c.length, c.width, c.diameter), parts };
    const json = JSON.stringify(document, null, 2);
    setFigureJson(json);
    setAiNotice('Vorlage wird als parametrische Baugruppe berechnet …');
    await createFigure(json);
  };

  const canEditEdges = params.kind !== 'sphere';
  const canCreate = status === 'ready' && !busy && (params.kind !== 'extrusion' || params.sketchPoints.length >= 3);

  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="./" aria-label="Anycube CAD Studio Startseite"><span className="brand-mark">A</span><span>ANYCUBE <small>CAD STUDIO · 2.0</small></span></a>
      <div className="top-actions"><span className="cloud-save-status" role="status">{storageStatus}</span><span className={`status ${status}`}><i />{status === 'ready' ? 'OpenCascade bereit' : status === 'error' ? 'Kernel-Fehler' : 'Initialisierung'}</span></div>
    </header>
    <nav className="workspace-nav" aria-label="Arbeitsbereiche">
      {([['cad','CAD-Konstruktion','Grundkörper & Bearbeitung'],['templates','Vorlagen','Fertige Konstruktionen'],['ai','KI & Python CAD','WaveSpeed · Python-Code'],['import','Import & Export','Dateien & Formate']] as const).map(([id,label,description]) => <button key={id} type="button" className={`workspace-tab ${activePage === id ? 'active' : ''}`} aria-current={activePage === id ? 'page' : undefined} onClick={() => setActivePage(id)}><strong>{label}</strong><small>{description}</small></button>)}
    </nav>
    <div className="workspace">
      <aside className={`panel ${activePage === 'import' ? 'panel-hidden' : ''}`}>
        {activePage === 'cad' && <div className="tool-page">
        <p className="eyebrow">PARAMETRISCHES MODELL</p><h2>Grundkörper</h2>
        {(Object.keys(names) as PrimitiveKind[]).map((shape) => <button key={shape} className={`tool ${params.kind === shape ? 'active' : ''}`} aria-pressed={params.kind === shape} onClick={() => { if (params.kind !== shape) { update('kind', shape); if (shape !== 'cylinder') update('thread', null); if (shape === 'sphere' || shape === 'extrusion') update('edgeTreatment', 'none'); if (shape === 'extrusion') update('hollow', null); setStl(null); setStep(null); setThreeMf(null); setBuiltParams(null); setOperationError(null); setMessage(`${names[shape]} ausgewählt. Bitte Maße prüfen und 3D-Modell berechnen.`); } }}>{names[shape]}</button>)}
        {params.kind === 'box' ? <>
          <label className="field-label">Breite X (mm)<input type="number" min="1" max="2000" value={params.width} onChange={(e) => update('width', Number(e.target.value))} /></label>
          <label className="field-label">Tiefe Y (mm)<input type="number" min="1" max="2000" value={params.depth} onChange={(e) => update('depth', Number(e.target.value))} /></label>
          <label className="field-label">Höhe Z (mm)<input type="number" min="1" max="2000" value={params.height} onChange={(e) => update('height', Number(e.target.value))} /></label>
        </> : params.kind === 'cylinder' ? <>
          <label className="field-label">Durchmesser (mm)<input type="number" min="1" max="2000" value={params.diameter} onChange={(e) => update('diameter', Number(e.target.value))} /></label>
          <label className="field-label">Höhe (mm)<input type="number" min="1" max="2000" value={params.height} onChange={(e) => update('height', Number(e.target.value))} /></label>
        </> : params.kind === 'sphere' ? <label className="field-label">Durchmesser (mm)<input type="number" min="1" max="2000" value={params.diameter} onChange={(e) => update('diameter', Number(e.target.value))} /></label> : <label className="field-label">Extrusionshöhe (mm)<input type="number" min="1" max="2000" value={params.height} onChange={(e) => update('height', Number(e.target.value))} /></label>}
        {params.kind === 'extrusion' && <>
          <div className="section-rule" /><p className="eyebrow">2D-SKIZZE · XY-EBENE</p>
          <p className="small-note">Klicke in das Zeichenfeld, um Punkte zu setzen. Koordinaten werden in mm mit 0,5-mm-Raster erfasst. Zeichenbereich: −50 bis +50 mm.</p>
          <svg className="sketch-canvas" viewBox="0 0 320 320" role="img" aria-label="2D-Skizze – hier Punkte für das Profil setzen" onClick={addSketchPoint}>
            <defs>
              <pattern id="sketch-grid-small" width="3" height="3" patternUnits="userSpaceOnUse"><path d="M 3 0 L 0 0 0 3" fill="none" stroke="#29384a" strokeWidth="0.35" /></pattern>
              <pattern id="sketch-grid-large" width="15" height="15" patternUnits="userSpaceOnUse"><rect width="15" height="15" fill="url(#sketch-grid-small)" /><path d="M 15 0 L 0 0 0 15" fill="none" stroke="#3b5068" strokeWidth="0.6" /></pattern>
            </defs>
            <rect x="0" y="0" width="320" height="320" fill="url(#sketch-grid-large)" />
            <line x1="160" y1="0" x2="160" y2="320" stroke="#6c8baa" strokeWidth="0.8" />
            <line x1="0" y1="160" x2="320" y2="160" stroke="#6c8baa" strokeWidth="0.8" />
            {params.sketchPoints.length >= 3 && <polygon points={sketchSvgPoints} fill="#4a9eff" fillOpacity="0.16" stroke="#65b4ff" strokeWidth="1.8" />}
            {params.sketchPoints.length > 0 && params.sketchPoints.length < 3 && <polyline points={sketchSvgPoints} fill="none" stroke="#65b4ff" strokeWidth="1.8" />}
            {params.sketchPoints.map(([x, y], index) => <g key={index}><circle cx={160 + x * 3} cy={160 - y * 3} r="3.5" fill="#65b4ff" /><text x={166 + x * 3} y={156 - y * 3} fill="#d9e8f7" fontSize="9">{index + 1}</text></g>)}
          </svg>
          <div className="sketch-actions"><button className="tool" disabled={params.sketchPoints.length === 0} onClick={() => update('sketchPoints', params.sketchPoints.slice(0, -1))}>Letzten Punkt entfernen</button><button className="tool" disabled={params.sketchPoints.length === 0} onClick={() => update('sketchPoints', [])}>Skizze leeren</button></div>
          <p className="small-note">{params.sketchPoints.length} Punkte · {params.sketchPoints.length >= 3 ? 'Profil kann extrudiert werden.' : 'Mindestens 3 Punkte erforderlich.'}</p>
          {params.sketchPoints.length > 0 && <div className="sketch-point-list" aria-label="Skizzenpunkte mit exakten Maßen">
            {params.sketchPoints.map(([x, y], index) => <div className="sketch-point-row" key={index}>
              <b>P{index + 1}</b>
              <label>X <input aria-label={`Punkt ${index + 1} X (mm)`} type="number" min="-50" max="50" step="0.5" value={x} onChange={(e) => updateSketchPoint(index, 0, Number(e.target.value))} /></label>
              <label>Y <input aria-label={`Punkt ${index + 1} Y (mm)`} type="number" min="-50" max="50" step="0.5" value={y} onChange={(e) => updateSketchPoint(index, 1, Number(e.target.value))} /></label>
            </div>)}
          </div>}
        </>}
        <div className="section-rule" /><p className="eyebrow">MEHRKÖRPER · BOOLESCHE OPERATIONEN</p>
        <label className="check-row"><input type="checkbox" checked={params.booleanOperation !== null} onChange={(e) => update('booleanOperation', e.target.checked ? { operation: 'subtract', kind: 'cylinder', width: 10, depth: 10, height: 25, diameter: 10, x: 0, y: 0, z: 0 } : null)} /> Zweiten Körper verwenden</label>
        {params.booleanOperation && <>
          <label className="field-label">Boolesche Operation<select aria-label="Boolesche Operation" value={params.booleanOperation.operation} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, operation: e.target.value as BooleanDefinition['operation'] })}><option value="union">Vereinigung – Körper verbinden</option><option value="subtract">Differenz – zweiten Körper abziehen</option><option value="intersect">Schnittmenge – gemeinsame Fläche</option></select></label>
          <label className="field-label">Zweiter Körper<select aria-label="Form des zweiten Körpers" value={params.booleanOperation.kind} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, kind: e.target.value as BooleanDefinition['kind'] })}><option value="box">Quader</option><option value="cylinder">Zylinder</option><option value="sphere">Kugel</option></select></label>
          {params.booleanOperation.kind === 'box' ? <>
            <label className="field-label">Breite X (mm)<input aria-label="Zweiter Körper Breite X" type="number" min="0.5" max="2000" value={params.booleanOperation.width} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, width: Number(e.target.value) })} /></label>
            <label className="field-label">Tiefe Y (mm)<input aria-label="Zweiter Körper Tiefe Y" type="number" min="0.5" max="2000" value={params.booleanOperation.depth} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, depth: Number(e.target.value) })} /></label>
          </> : <label className="field-label">Durchmesser (mm)<input aria-label="Zweiter Körper Durchmesser" type="number" min="0.5" max="2000" value={params.booleanOperation.diameter} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, diameter: Number(e.target.value) })} /></label>}
          {params.booleanOperation.kind !== 'sphere' && <label className="field-label">Höhe Z (mm)<input aria-label="Zweiter Körper Höhe Z" type="number" min="0.5" max="2000" value={params.booleanOperation.height} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, height: Number(e.target.value) })} /></label>}
          <p className="small-note">Position des zweiten Körpers in mm: X/Y legen die Mitte fest, Z die Unterkante (bei Kugeln den Mittelpunkt). Der Ursprung richtet sich nach dem gewählten Grundkörper.</p>
          <div className="hole-draft">
            <label className="field-label">Position X (mm)<input aria-label="Zweiter Körper Position X" type="number" step="0.5" value={params.booleanOperation.x} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, x: Number(e.target.value) })} /></label>
            <label className="field-label">Position Y (mm)<input aria-label="Zweiter Körper Position Y" type="number" step="0.5" value={params.booleanOperation.y} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, y: Number(e.target.value) })} /></label>
            <label className="field-label">Position Z (mm)<input aria-label="Zweiter Körper Position Z" type="number" step="0.5" value={params.booleanOperation.z} onChange={(e) => update('booleanOperation', { ...params.booleanOperation!, z: Number(e.target.value) })} /></label>
          </div>
        </>}
        <div className="section-rule" /><p className="eyebrow">KANTENBEARBEITUNG</p>
        <label className="field-label">Bearbeitung<select value={params.edgeTreatment} disabled={!canEditEdges} onChange={(e) => update('edgeTreatment', e.target.value as EdgeTreatment)}><option value="none">Keine</option><option value="fillet">Abrundung</option><option value="chamfer">Fase</option></select></label>
        {params.edgeTreatment !== 'none' && <label className="field-label">Radius / Fasenmaß (mm)<input type="number" min="0.1" step="0.1" value={params.edgeAmount} onChange={(e) => update('edgeAmount', Number(e.target.value))} /></label>}
        {!canEditEdges && <p className="small-note">Eine Kugel besitzt keine scharfen Außenkanten zum Abrunden oder Anfasen.</p>}
        <div className="section-rule" /><p className="eyebrow">HOHLKÖRPER · WANDSTÄRKE</p>
        <label className="check-row"><input type="checkbox" checked={params.hollow !== null} disabled={params.kind === 'extrusion'} onChange={(e) => update('hollow', e.target.checked ? { wallThickness: 2, bottomThickness: 3, openTop: true } : null)} /> Hohlkörper aktivieren</label>
        {params.hollow && <>
          <label className="field-label">Wandstärke (mm)<input type="number" min="0.5" step="0.5" value={params.hollow.wallThickness} onChange={(e) => update('hollow', { ...params.hollow!, wallThickness: Number(e.target.value) })} /></label>
          {params.kind !== 'sphere' && <>
            <label className="field-label">Boden- / Deckelstärke (mm)<input type="number" min="0.5" step="0.5" value={params.hollow.bottomThickness} onChange={(e) => update('hollow', { ...params.hollow!, bottomThickness: Number(e.target.value) })} /></label>
            <label className="field-label">Öffnung<select value={params.hollow.openTop ? 'open' : 'closed'} onChange={(e) => update('hollow', { ...params.hollow!, openTop: e.target.value === 'open' })}><option value="open">Oben offen</option><option value="closed">Geschlossen</option></select></label>
          </>}
          {params.kind === 'sphere' && <p className="small-note">Die Kugel wird als geschlossene Hohlkugel mit gleichmäßiger Wandstärke erzeugt.</p>}
        </>}
        <div className="section-rule" /><p className="eyebrow">SPARDOSE · PARAMETRISCH</p>
        <p className="small-note">Erzeugt einen hohlen Dosenkörper mit Gewindehals und einen separaten Schraubdeckel. Beide Bauteile werden einzeln als CAD-Volumenkörper berechnet.</p>
        <div className="hole-draft">
          <label className="field-label">Außendurchmesser Dose (mm)<input type="number" min="20" max="2000" step="1" value={spardoseDiameter} onChange={(e) => setSpardoseDiameter(Math.max(20, Number(e.target.value) || 20))} /></label>
          <label className="field-label">Dosenhöhe (mm)<input type="number" min="20" max="2000" step="1" value={spardoseHeight} onChange={(e) => setSpardoseHeight(Math.max(20, Number(e.target.value) || 20))} /></label>
          <label className="field-label">Wandstärke (mm)<input type="number" min="1" max="20" step="0.1" value={spardoseWall} onChange={(e) => setSpardoseWall(Math.max(1, Number(e.target.value) || 1))} /></label>
          <label className="field-label">Bodenstärke (mm)<input type="number" min="1" max="20" step="0.1" value={spardoseBottom} onChange={(e) => setSpardoseBottom(Math.max(1, Number(e.target.value) || 1))} /></label>
          <label className="field-label">Gewindegröße<select value={spardoseThread} onChange={(e) => setSpardoseThread(e.target.value as ThreadSize)}>{(['M3','M4','M5','M6','M8','M10','M12'] as ThreadSize[]).map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
          <label className="field-label">Gewindelänge (mm)<input type="number" min="2" max="50" step="0.5" value={spardoseThreadDepth} onChange={(e) => setSpardoseThreadDepth(Math.max(2, Number(e.target.value) || 2))} /></label>
        </div>
        <button className="tool add-hole" disabled={spardoseBusy || busy || status !== 'ready'} onClick={() => void createSpardose()}>{spardoseBusy ? 'Spardose wird berechnet …' : 'Spardose + passenden Deckel erstellen'}</button>
        <p className="small-note">{spardoseStatus}</p>
        <div className="export-row">
          <button className="tool" disabled={!spardoseLidStl} onClick={() => download(spardoseLidStl, 'stl', 'anycube-spardose-deckel')}>Deckel STL</button>
          <button className="tool" disabled={!spardoseLidStep} onClick={() => download(spardoseLidStep, 'step', 'anycube-spardose-deckel')}>Deckel STEP</button>
          <button className="tool" disabled={!spardoseLid3mf} onClick={() => download(spardoseLid3mf, '3mf', 'anycube-spardose-deckel')}>Deckel 3MF</button>
        </div>
        <div className="section-rule" /><p className="eyebrow">METRISCHE GEWINDE · NEU</p>
        <p className="small-note">Erzeugt echte schraubenförmige ISO-Metrik-Außen- und Innengewinde als 3D-Volumengeometrie. Außengewinde auf Zylindern, Innengewinde in Quadern und Zylindern.</p>
        <label className="field-label">Gewindeart<select value={threadMode} onChange={(e) => setThreadMode(e.target.value as 'external' | 'internal')}><option value="external">Außengewinde</option><option value="internal">Innengewinde</option></select></label>
        <label className="field-label">Gewindegröße<select value={threadSize} onChange={(e) => setThreadSize(e.target.value as ThreadSize)}>{(['M3','M4','M5','M6','M8','M10','M12'] as ThreadSize[]).map((size) => <option key={size} value={size}>{size} · Regelgewinde</option>)}</select></label>
        <div className="hole-draft">
          {threadMode === 'internal' && <>
            <label className="field-label">Position X (mm)<input type="number" step="0.5" value={threadDraft.x} onChange={(e) => setThreadDraft((v) => ({ ...v, x: Number(e.target.value) }))} /></label>
            <label className="field-label">Position Y (mm)<input type="number" step="0.5" value={threadDraft.y} onChange={(e) => setThreadDraft((v) => ({ ...v, y: Number(e.target.value) }))} /></label>
          </>}
          <label className="field-label">Gewindebeginn Z (mm)<input type="number" min="0" step="0.5" value={threadDraft.z} onChange={(e) => setThreadDraft((v) => ({ ...v, z: Number(e.target.value) }))} /></label>
          <label className="field-label">Gewindetiefe (mm)<input type="number" min="1" step="0.5" value={threadDraft.depth} onChange={(e) => setThreadDraft((v) => ({ ...v, depth: Number(e.target.value) }))} /></label>
        </div>
        <button className="tool add-hole" disabled={params.kind === 'extrusion' || (threadMode === 'external' ? params.kind !== 'cylinder' : params.kind === 'sphere')} onClick={applyThread}>+ {threadMode === 'external' ? 'Außengewinde' : 'Innengewinde'} anwenden</button>
        {params.thread && <p className="small-note">Aktiv: {params.thread.mode === 'external' ? 'Außengewinde' : 'Innengewinde'} {params.thread.size} · Start Z {params.thread.z ?? 0} mm · Tiefe {params.thread.depth ?? params.height} mm.</p>}
        <button className="tool" disabled={!params.thread} onClick={() => update('thread', null)}>Gewinde entfernen</button>
        <div className="section-rule" /><p className="eyebrow">BOHRUNGEN · NEU</p>
        <p className="small-note">Bohrungen verlaufen parallel zur Z-Achse. X/Y werden von der Bauteilmitte aus gemessen. Eine leere Tiefe erzeugt eine Durchgangsbohrung; ein Zahlenwert erzeugt ein Sackloch von der Unterseite.</p>
        <div className="hole-draft">
          <label className="field-label">Position X (mm)<input type="number" step="0.5" value={holeDraft.x} onChange={(e) => setHoleDraft((v) => ({ ...v, x: Number(e.target.value) }))} /></label>
          <label className="field-label">Position Y (mm)<input type="number" step="0.5" value={holeDraft.y} onChange={(e) => setHoleDraft((v) => ({ ...v, y: Number(e.target.value) }))} /></label>
          <label className="field-label">Durchmesser (mm)<input type="number" min="0.5" step="0.5" value={holeDraft.diameter} onChange={(e) => setHoleDraft((v) => ({ ...v, diameter: Number(e.target.value) }))} /></label>
          <label className="field-label">Tiefe (mm, leer = Durchgang)<input type="number" min="0.5" max={params.height} step="0.5" value={holeDraft.depth ?? ''} onChange={(e) => setHoleDraft((v) => ({ ...v, depth: e.target.value === '' ? null : Number(e.target.value) }))} /></label>
          <button className="tool add-hole" disabled={params.holes.length >= 32} onClick={addHole}>+ Bohrung hinzufügen</button>
        </div>
        <div className="hole-list-head"><b>Vorhandene Bohrungen</b><span>{params.holes.length}/32</span></div>
        {params.holes.length === 0 ? <p className="small-note">Noch keine Bohrungen angelegt.</p> : <div className="hole-list">{params.holes.map((hole, index) => <div className="hole-item" key={hole.id}>
          <div className="hole-item-title"><b>Bohrung {index + 1}</b><button aria-label={`Bohrung ${index + 1} entfernen`} onClick={() => removeHole(hole.id)}>×</button></div>
          <div className="hole-coordinates">
            <label>X<input type="number" step="0.5" value={hole.x} onChange={(e) => updateHole(hole.id, 'x', Number(e.target.value))} /></label>
            <label>Y<input type="number" step="0.5" value={hole.y} onChange={(e) => updateHole(hole.id, 'y', Number(e.target.value))} /></label>
            <label>Ø<input type="number" min="0.5" step="0.5" value={hole.diameter} onChange={(e) => updateHole(hole.id, 'diameter', Number(e.target.value))} /></label>
            <label>Tiefe<input type="number" min="0.5" max={params.height} step="0.5" placeholder="Durchgang" value={hole.depth ?? ''} onChange={(e) => updateHole(hole.id, 'depth', e.target.value === '' ? null : Number(e.target.value))} /></label>
          </div>
        </div>)}</div>}

        </div>}
        {activePage === 'templates' && <div className="tool-page">
        <p className="eyebrow">KONSTRUKTIONSELEMENTE · VORLAGEN</p>
        <p className="small-note">Parametrische Baugruppen für Montage, Griffe und Halter. Maße in mm; die Vorlage wird direkt als editierbare Einzelteil-Konstruktion geladen.</p>
        <label className="field-label">Konstruktionstyp<select value={constructionType} onChange={(e) => setConstructionType(e.target.value as typeof constructionType)}>
          <option value="angle">Winkel / Verbinder</option><option value="knob">Knauf / Griffknopf</option><option value="grip">Bügelgriff / Handtuchhalter</option><option value="clamp">U-Klemme mit Spindel</option><option value="towel">Wandhalter mit Ausleger</option>
        </select></label>
        <div className="construction-grid">
          {constructionType === 'angle' && <>
            <label className="field-label">Schenkellänge<input type="number" min="10" value={construction.length} onChange={(e) => setConstruction((v) => ({ ...v, length: Number(e.target.value) }))} /></label>
            <label className="field-label">Schenkelhöhe<input type="number" min="10" value={construction.height} onChange={(e) => setConstruction((v) => ({ ...v, height: Number(e.target.value) }))} /></label>
            <label className="field-label">Breite<input type="number" min="5" value={construction.width} onChange={(e) => setConstruction((v) => ({ ...v, width: Number(e.target.value) }))} /></label>
            <label className="field-label">Winkel (°)<input type="number" min="15" max="165" value={construction.angle} onChange={(e) => setConstruction((v) => ({ ...v, angle: Number(e.target.value) }))} /></label>
          </>}
          {constructionType === 'knob' && <>
            <label className="field-label">Knauf-Ø<input type="number" min="8" value={construction.diameter} onChange={(e) => setConstruction((v) => ({ ...v, diameter: Number(e.target.value) }))} /></label>
            <label className="field-label">Zapfenlänge<input type="number" min="5" value={construction.height} onChange={(e) => setConstruction((v) => ({ ...v, height: Number(e.target.value) }))} /></label>
          </>}
          {constructionType === 'grip' && <>
            <label className="field-label">Grifflänge<input type="number" min="30" value={construction.length} onChange={(e) => setConstruction((v) => ({ ...v, length: Number(e.target.value) }))} /></label>
            <label className="field-label">Befestigungsabstand<input type="number" min="30" value={construction.spacing} onChange={(e) => setConstruction((v) => ({ ...v, spacing: Number(e.target.value) }))} /></label>
            <label className="field-label">Ausladung / Höhe<input type="number" min="10" value={construction.height} onChange={(e) => setConstruction((v) => ({ ...v, height: Number(e.target.value) }))} /></label>
            <label className="field-label">Stangen-Ø<input type="number" min="6" value={construction.thickness} onChange={(e) => setConstruction((v) => ({ ...v, thickness: Number(e.target.value) }))} /></label>
          </>}
          {constructionType === 'clamp' && <>
            <label className="field-label">Gesamtbreite<input type="number" min="15" value={construction.length} onChange={(e) => setConstruction((v) => ({ ...v, length: Number(e.target.value) }))} /></label>
            <label className="field-label">Klemmenhöhe<input type="number" min="15" value={construction.height} onChange={(e) => setConstruction((v) => ({ ...v, height: Number(e.target.value) }))} /></label>
            <label className="field-label">Klemmöffnung<input type="number" min="5" value={construction.gap} onChange={(e) => setConstruction((v) => ({ ...v, gap: Number(e.target.value) }))} /></label>
            <label className="field-label">Materialstärke<input type="number" min="3" value={construction.thickness} onChange={(e) => setConstruction((v) => ({ ...v, thickness: Number(e.target.value) }))} /></label>
          </>}
          {constructionType === 'towel' && <>
            <label className="field-label">Wandplatte Breite<input type="number" min="15" value={construction.length} onChange={(e) => setConstruction((v) => ({ ...v, length: Number(e.target.value) }))} /></label>
            <label className="field-label">Wandplatte Höhe<input type="number" min="15" value={construction.height} onChange={(e) => setConstruction((v) => ({ ...v, height: Number(e.target.value) }))} /></label>
            <label className="field-label">Ausladung<input type="number" min="15" value={construction.width} onChange={(e) => setConstruction((v) => ({ ...v, width: Number(e.target.value) }))} /></label>
            <label className="field-label">Stangen-Ø<input type="number" min="6" value={construction.diameter} onChange={(e) => setConstruction((v) => ({ ...v, diameter: Number(e.target.value) }))} /></label>
          </>}
        </div>
        <label className="field-label">Material- / Wandstärke (mm)<input type="number" min="2" value={construction.thickness} onChange={(e) => setConstruction((v) => ({ ...v, thickness: Number(e.target.value) }))} /></label>
        <button className="tool ai-action" disabled={status !== 'ready' || busy} onClick={() => void buildConstructionTemplate()}>Vorlage als 3D-Modell erstellen</button>
        </div>}
        {activePage === 'ai' && <div className="tool-page">
        <p className="eyebrow">PYTHON CAD WORKSPACE</p><h2>Python-CAD-Arbeitsplatz</h2><p className="small-note">Hier laufen Bild-zu-3D, KI-Konstruktion und parametrische Modellierung zusammen. Grundsatz: Anycube versucht zuerst ein editierbares CAD-Modell zu erzeugen; Mesh ist der Fallback für organische Formen.</p><div className="section-rule" /><p className="eyebrow">BILD ZU 3D · WAVESPEED</p>
        <p className="small-note">Bild-zu-3D erzeugt derzeit ein Mesh (GLB) als Formvorlage. Es wird nicht automatisch in parametrisches CAD zurückverwandelt. Für maßlich editierbare Konstruktionen nutze darunter die KI-CAD-Erstellung; die automatische Bild-zu-CadQuery-Rekonstruktion ist ein nächster Entwicklungsschritt. WaveSpeed-Aufträge können kostenpflichtig sein.</p>
        <div className="field-grid">
          <label className="field-label">Gewünschte Breite (mm)
            <input type="number" min="1" max="1000" step="1" value={waveSpeedTargetWidth} onChange={(event) => setWaveSpeedTargetWidth(Math.max(1, Number(event.target.value) || 1))} />
          </label>
          <label className="field-label">Gewünschte Länge (mm)
            <input type="number" min="1" max="1000" step="1" value={waveSpeedTargetLength} onChange={(event) => setWaveSpeedTargetLength(Math.max(1, Number(event.target.value) || 1))} />
          </label>
          <label className="field-label">Gewünschte Höhe (mm)
            <input type="number" min="1" max="1000" step="1" value={waveSpeedTargetHeight} onChange={(event) => setWaveSpeedTargetHeight(Math.max(1, Number(event.target.value) || 1))} />
          </label>
        </div>
        <p className="small-note">Alle drei Maße werden beim Import exakt eingestellt. Dadurch können sich die Proportionen des KI-Modells verändern.</p>
        <label className="field-label">Referenzbild (PNG/JPG/WEBP)
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { setWaveSpeedFile(event.target.files?.[0] ?? null); setWaveSpeedId(''); setWaveSpeedDetails(''); }} />
        </label>
        {waveSpeedFile && <p className="small-note">Ausgewählt: {waveSpeedFile.name} · {(waveSpeedFile.size / 1024 / 1024).toFixed(2)} MB</p>}
        <button className="tool ai-action" disabled={!waveSpeedFile || waveSpeedBusy} onClick={() => void startWaveSpeed()}>{waveSpeedBusy ? 'WaveSpeed arbeitet …' : 'Bild an WaveSpeed senden'}</button>
        <button className="tool" disabled={!waveSpeedId || waveSpeedBusy} onClick={() => void checkWaveSpeedResult()}>3D-Ergebnis / Status prüfen</button>
        <p className="small-note" role="status">{waveSpeedStatus}</p>
        {waveSpeedDetails && <details><summary className="small-note">Technische Antwort anzeigen</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:10,color:'#a9c5cc'}}>{waveSpeedDetails}</pre></details>}
        <div className="section-rule" /><p className="eyebrow">KI-KONSTRUKTION · WAVESPEED LLM</p>
        <p className="small-note">Beschreibe dein Bauteil oder deine Figur möglichst mit bekannten Maßen. Die KI erstellt eine parametrische Teileliste mit Abmessungen, Positionen und Verbindungen. Anycube validiert sie und übergibt sie anschließend an den OpenCascade-Kern.</p>
        <label className="field-label">Referenzbild für parametrisches Bild-CAD<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setReferenceImage(event.target.files?.[0] ?? null)} /></label>
        {referenceImage && <p className="small-note">Bild gewählt: {referenceImage.name} · {(referenceImage.size / 1024 / 1024).toFixed(2)} MB</p>}
        <button className="primary" type="button" disabled={!referenceImage || imageCadBusy || stagedCadBusy} onClick={() => void generateStagedCadFromImage()}>{imageCadBusy ? 'Bild wird analysiert und konstruiert …' : 'Bild analysieren und parametrisch konstruieren'}</button>
        <label className="field-label">Was soll konstruiert werden?<textarea className="ai-textarea" rows={5} value={aiDescription} onChange={(e) => setAiDescription(e.target.value)} placeholder="z. B. Eine Spardose, 120 mm hoch, 60 mm Durchmesser, mit Münzschlitz und separatem Schraubdeckel." /></label>
        <p className="small-note">Modell: DeepSeek V4 Flash über WaveSpeed · API-Schlüssel bleibt sicher in Supabase.</p>

        <button className="tool" type="button" onClick={() => setAiDescription('Erstelle eine druckbare, freundliche kleine Roboter-Figur, etwa 100 mm hoch, auf einer stabilen runden Standplatte. Aufbau von unten nach oben: runde flache Grundplatte, zwei getrennte breite Füße, zwei kurze Beine, ein kompakter rechteckiger Körper mit leicht abgerundeter Anmutung durch einfache Grundkörper, zwei seitliche Arme, ein kugelförmiger Kopf, zwei kleine Augen und eine kurze Antenne. Nutze passende CadQuery-Grundkörper und sinnvolle Positionen. Gliedmaßen dürfen separate Körper sein; verbundene Teile sollen vereinigt werden. Maße so wählen, dass nichts schwebt und die Figur gut 3D-druckbar ist. Baue in 8 bis 14 klaren Schritten von unten nach oben.')}>Beispiel-Figur laden: kleiner Roboter</button>
        <button className="primary" disabled={!aiDescription.trim() || stagedCadBusy} onClick={() => void generateStagedCad()}>{stagedCadBusy ? 'KI baut CAD Schritt für Schritt …' : 'Dittert-Modus: Konstruktion von unten nach oben'}</button>
        <p className="small-note">Die KI erstellt aus Text oder Referenzbild einen geordneten parametrischen Bauplan. CadQuery berechnet nach jedem Bauteil den Zwischenstand. Bildkonturen können als extrudierte 2D-Profile übernommen werden; komplexe Gitter und Schrift benötigen weitere CAD-Features.</p>
        {stagedCadPlan && <div className="cadquery-code-panel">
          <b>Bestehendes Modell gezielt ändern</b>
          <p className="small-note">Anycube übergibt den aktuellen parametrischen Bauplan an die KI. Nicht betroffene Features sollen erhalten bleiben; CadQuery prüft danach das vollständige Modell.</p>
          <label className="field-label">Gewünschte Änderung<textarea className="ai-textarea" rows={3} value={aiEditInstruction} onChange={(event) => setAiEditInstruction(event.target.value)} placeholder="z. B. Vergrößere das mittige Loch auf 8 mm und lasse alle anderen Maße unverändert." /></label>
          <button className="primary" type="button" disabled={!aiEditInstruction.trim() || stagedCadBusy} onClick={() => void editExistingCadModel()}>{stagedCadBusy ? "Modell wird geändert …" : "Bestehendes Modell ändern"}</button>
        </div>}
        {stagedCadPlan && <div className="cadquery-code-panel"><b>{stagedCadPlan.name}</b><p className="small-note">{stagedCadPlan.summary || 'Parametrischer Konstruktionsplan'} · Schritt {stagedCadIndex}/{stagedCadPlan.features.length}</p><ol>{stagedCadPlan.features.map((feature: any, index: number) => <li key={feature.id} style={{opacity:index < stagedCadIndex ? 1 : 0.55}}>{index < stagedCadIndex ? '✓ ' : ''}{feature.name} — {feature.kind} · {feature.dimensions.join(' × ')} mm</li>)}</ol>{stagedCadLog.map((line, index) => <p className="small-note" key={index}>{line}</p>)}</div>}
\n        <button className="primary" disabled={!aiDescription.trim() || aiCadBusy} onClick={() => void generateAiCad()}>{aiCadBusy ? 'KI konstruiert …' : 'KI-CAD-Auftrag erstellen'}</button>
        <button className="tool" disabled={!aiDescription.trim()} onClick={buildFigurePrompt}>Alternativ: Figuren-Prompt kopieren</button>
        {aiNotice && <p className="small-note" role="status">{aiNotice}</p>}
        <div className="section-rule" />
        <p className="eyebrow">PARAMETRISCHES FIGUREN-CAD · MODELLQUELLE</p>
        <p className="small-note">Hier liegt die eigentliche Konstruktionsbeschreibung. Jedes Teil besitzt Maße, Position und Drehung. Du kannst den JSON-Auftrag prüfen und bearbeiten; anschließend baut der OpenCascade-Kern daraus ein echtes CAD-Modell mit STL-, STEP- und 3MF-Ausgabe.</p>
        <label className="field-label">Parametrischer CAD-Auftrag · JSON
          <textarea className="ai-textarea ai-json" rows={16} value={figureJson} onChange={(event) => { setFigureJson(event.target.value); setBuiltFigureJson(null); }} placeholder={'Hier erscheint der CAD-Auftrag der KI.\nBeispiel: Quader 40 × 30 × 20 mm, Position X/Y/Z …'} />
        </label>
        <p className="small-note">{readAssemblyDocument() ? 'Gültiger Auftrag · ' + readAssemblyDocument()!.parts.length + ' parametrische Bauteile erkannt.' : figureJson.trim() ? 'JSON noch ungültig oder unvollständig. Bitte prüfen.' : 'Noch kein parametrischer Auftrag vorhanden. Zuerst eine Beschreibung eingeben und „KI-CAD-Auftrag erstellen“ wählen.'}</p>
        <button className="primary" disabled={!figureJson.trim() || busy || status !== 'ready'} onClick={() => void createFigure()}>
          {busy ? 'CAD-Körper werden berechnet …' : 'Parametrisches CAD-Modell berechnen'}
        </button>
        <p className="small-note">Die Maße werden aus diesem Auftrag an den CAD-Kern übergeben. Nach der Berechnung kannst du die Geometrie in der 3D-Ansicht prüfen und als STL, STEP oder 3MF exportieren.</p>

        <div className="section-rule" />
        <p className="eyebrow">CADQUERY · NEUER RECHENKERN</p>
        <p className="small-note">Der neue CadQuery-Server ist angebunden. In diesem ersten Schritt kannst du den aktuell gewählten Quader, Zylinder oder die Kugel damit berechnen und als STL/STEP übernehmen. Freie Python-Code-Ausführung folgt erst mit einer abgesicherten Laufzeit.</p>
        <button className="tool ai-action" disabled={cadQueryBusy || busy} onClick={() => void buildCurrentPrimitiveWithCadQuery()}>{cadQueryBusy ? 'CadQuery rechnet …' : 'Aktuelles Grundmodell mit CadQuery berechnen'}</button>
        <p className="small-note" role="status">{cadQueryStatus}</p>
        {cadQueryCode && <div className="cadquery-code-panel">
          <div className="export-row" style={{justifyContent:'space-between',alignItems:'center'}}>
            <b>CadQuery-Python · Berechnungsgrundlage</b>
            <button type="button" className="tool" onClick={() => { void navigator.clipboard?.writeText(cadQueryCode); setCadQueryStatus('CadQuery-Python-Code in die Zwischenablage kopiert.'); }}>Code kopieren</button>
          </div>
          <p className="small-note">{cadQueryModelInfo}</p>
          <pre className="ai-textarea ai-json" style={{whiteSpace:'pre',overflowX:'auto',fontSize:12,lineHeight:1.55,maxHeight:320}}>{cadQueryCode}</pre>
          <p className="small-note">Hinweis: Das ist der lesbare CadQuery-Code zur angeforderten Grundform. Der Server erzeugt das Modell derzeit über eine geprüfte Feature-Beschreibung und führt diesen angezeigten Text noch nicht direkt aus.</p>
        </div>}
        <p className="eyebrow">PYTHON CAD · ÜBERGANGSKERN</p>
        <p className="small-note">Der Python-Code-Editor ist bereits vorhanden. Aktuell rechnet noch Build123d im Hintergrund. Die Umstellung auf CadQuery folgt; bis dahin bleibt dieser Übergangskern sichtbar und testbar.</p>
        <button className="primary" disabled={!aiDescription.trim() || cadCodeBusy} onClick={() => void generateCadCode()}>{cadCodeBusy ? 'KI schreibt CAD-Code …' : 'Build123d-CAD-Code mit KI erzeugen'}</button>
        <label className="field-label">CAD-Code / Python<textarea className="ai-textarea ai-json" rows={14} value={cadCode} onChange={(event) => setCadCode(event.target.value)} placeholder="body = Pos(0, 0, 10) * Box(40, 30, 20)\nresult = body" /></label>
        <button className="tool ai-action" disabled={!cadCode.trim() || cadCodeBusy} onClick={() => void executeCadCode()}>{cadCodeBusy ? 'Build123d rechnet …' : 'CAD-Code prüfen und 3D-Modell erstellen'}</button>
        <p className="small-note" role="status">{cadCodeStatus}</p>
        {cadCodeNotes.length > 0 && <ul>{cadCodeNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
        
        </div>}
        {activePage === 'assembly' && <div className="tool-page">
        <p className="eyebrow">BAUGRUPPEN-EDITOR</p>
        <p className="small-note">Einzelteile ergänzen und als separates Druckteil oder verschmolzenen Körper definieren. Positionen in mm.</p>
        {readAssemblyDocument() && <>
          <p className="small-note">Baugruppe: {readAssemblyDocument()!.name} · {readAssemblyDocument()!.parts.length} Teile · {readAssemblyDocument()!.parts.filter((part) => part.assembly === 'separate').length} separate Druckteile</p>
          <div className="assembly-parts">{readAssemblyDocument()!.parts.map((part) => <div className="assembly-part" key={part.id}>
            <span><strong>{part.name}</strong><small>{part.kind} · {part.assembly === 'separate' ? 'Separat' : 'Verschmelzen'} · X {part.position.x} / Y {part.position.y} / Z {part.position.z} mm</small></span>
            <button type="button" className="tool" onClick={() => removeAssemblyPart(part.id)}>Entfernen</button>
          </div>)}</div>
        </>}
        <div className="hole-draft">
          <label className="field-label">Bauteilname<input value={assemblyPartName} onChange={(e) => setAssemblyPartName(e.target.value)} /></label>
          <label className="field-label">Grundform<select value={assemblyPartKind} onChange={(e) => setAssemblyPartKind(e.target.value as typeof assemblyPartKind)}><option value="box">Quader</option><option value="cylinder">Zylinder</option><option value="sphere">Kugel</option></select></label>
          <label className="field-label">Bauart<select value={assemblyPartMode} onChange={(e) => setAssemblyPartMode(e.target.value as typeof assemblyPartMode)}><option value="separate">Eigenes Druckteil</option><option value="union">Mit Hauptkörper verbinden</option></select></label>
          <label className="field-label">{assemblyPartKind === 'box' ? 'Breite (mm)' : 'Durchmesser (mm)'}<input type="number" min="0.5" step="0.5" value={assemblyPartWidth} onChange={(e) => setAssemblyPartWidth(Math.max(0.5, Number(e.target.value) || 0.5))} /></label>
          {assemblyPartKind === 'box' && <label className="field-label">Tiefe (mm)<input type="number" min="0.5" step="0.5" value={assemblyPartDepth} onChange={(e) => setAssemblyPartDepth(Math.max(0.5, Number(e.target.value) || 0.5))} /></label>}
          {assemblyPartKind !== 'sphere' && <label className="field-label">Höhe (mm)<input type="number" min="0.5" step="0.5" value={assemblyPartHeight} onChange={(e) => setAssemblyPartHeight(Math.max(0.5, Number(e.target.value) || 0.5))} /></label>}
          <label className="field-label">Position X (mm)<input type="number" step="0.5" value={assemblyPartX} onChange={(e) => setAssemblyPartX(Number(e.target.value))} /></label>
          <label className="field-label">Position Y (mm)<input type="number" step="0.5" value={assemblyPartY} onChange={(e) => setAssemblyPartY(Number(e.target.value))} /></label>
          <label className="field-label">Position Z (mm)<input type="number" step="0.5" value={assemblyPartZ} onChange={(e) => setAssemblyPartZ(Number(e.target.value))} /></label>
        </div>
        {assemblyPartKind === 'cylinder' && <div className="thread-assembly-settings">
          <label className="check-row"><input type="checkbox" checked={assemblyThreadEnabled} onChange={(e) => setAssemblyThreadEnabled(e.target.checked)} /> Echtes metrisches Gewinde erzeugen</label>
          {assemblyThreadEnabled && <>
            <div className="field-grid">
              <label className="field-label">Gewindeart<select value={assemblyThreadMode} onChange={(e) => setAssemblyThreadMode(e.target.value as 'internal' | 'external')}><option value="internal">Innengewinde</option><option value="external">Außengewinde</option></select></label>
              <label className="field-label">Größe<select value={assemblyThreadSize} onChange={(e) => setAssemblyThreadSize(e.target.value as ThreadSize)}>{(['M3','M4','M5','M6','M8','M10','M12'] as ThreadSize[]).map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
              <label className="field-label">Gewindetiefe (mm)<input type="number" min="1" step="0.5" value={assemblyThreadDepth} onChange={(e) => setAssemblyThreadDepth(Number(e.target.value))} /></label>
              <label className="field-label">Start ab Unterkante (mm)<input type="number" min="0" step="0.5" value={assemblyThreadStart} onChange={(e) => setAssemblyThreadStart(Number(e.target.value))} /></label>
              <label className="field-label">Radiales Spiel (mm)<input type="number" min="0" max="0.5" step="0.05" value={assemblyThreadClearance} onChange={(e) => setAssemblyThreadClearance(Number(e.target.value))} /></label>
            </div>
            <p className="small-note">Gewinde wird im CAD-Kern erzeugt. Das Spiel beeinflusst aktuell den Kern-/Bohrungsdurchmesser; Passung und Druckbarkeit müssen am Probedruck geprüft werden.</p>
          </>}
        </div>}
        <button type="button" className="tool add-hole" onClick={addAssemblyPart} disabled={!readAssemblyDocument()}>Bauteil zur Baugruppe hinzufügen</button>
        {/* Baugruppen-JSON-Eingabe vorerst ausgeblendet; Daten und Funktionen bleiben erhalten. */}        <div className="section-rule" /><p className="eyebrow">BUILD123D · ONLINE-TESTSERVER</p>
        <p className="small-note">Verbinde den separat gehosteten Python-CAD-Kern. Der Test sendet deine Figuren-Teile an den Server und lädt das Ergebnis als STL/STEP in diese Arbeitsfläche.</p>
        <p className="small-note">Fester Render-Server: anycube-build123d.onrender.com</p>
        <div className="export-row"><button className="tool" onClick={() => void testBuild123dConnection()}>Python-Kern-Verbindung testen</button></div>
        <p className="small-note" role="status">{build123dStatus}</p>
        </div>}
        {activePage === 'cad' && <>
        <div className="section-rule" />
        <button className="primary" disabled={!canCreate} onClick={create}>{busy ? 'Berechne …' : '3D-Modell berechnen'}</button>
        <div className="export-row"><button className="tool" disabled={!stl || busy || modelOutOfDate} onClick={() => download(stl, 'stl')}>STL</button><button className="tool" disabled={!step || busy || modelOutOfDate} onClick={() => download(step, 'step')}>STEP</button><button className="tool" disabled={!threeMf || busy || modelOutOfDate} onClick={() => download(threeMf, '3mf')}>3MF</button></div>
        </>}
      </aside>
      <section className="viewport-panel">
        <div className="viewport-head"><div><b>{names[params.kind]}</b><span> · OpenCascade B-Rep</span></div><div className="viewport-tools"><button type="button" className="tool" onClick={() => { if (cameraRef.current && controlsRef.current) { cameraRef.current.position.set(260, 230, 280); controlsRef.current.target.set(0, 0, 25); controlsRef.current.update(); } }}>3D-Ansicht</button><button type="button" className="tool" onClick={() => { if (cameraRef.current && controlsRef.current) { cameraRef.current.position.set(0, 0, 360); controlsRef.current.target.set(0, 0, 0); controlsRef.current.update(); } }}>Oben</button><button type="button" className="tool" onClick={() => { if (cameraRef.current && controlsRef.current) { cameraRef.current.position.set(0, -360, 80); controlsRef.current.target.set(0, 0, 30); controlsRef.current.update(); } }}>Vorne</button><span className="unit-tag">{modelOutOfDate ? 'Änderungen noch nicht berechnet' : 'Bauplatte 220 × 220 mm · mm'}</span></div></div>
        <div className="viewport" ref={viewportRef} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files?.[0]; if (file) void importFile(file); }}><div className="viewport-label">3D-MODELL · DREHEN / ZOOMEN MIT MAUS ODER TOUCH</div>{!stl && <div className="empty-overlay"><div className="wire-cube">◇</div><h1>Dein CAD-Arbeitsbereich</h1><p>Maße festlegen und „3D-Modell berechnen“ wählen.</p></div>}</div>
        <div className="message"><b>CAD-Systemstatus</b><p aria-live="polite">{operationError ?? (modelOutOfDate ? 'Die Parameter wurden geändert. Bitte das Modell neu berechnen, bevor du STL, STEP oder 3MF exportierst.' : message)}</p><div className={(selectedCadFace || selectedCadEdge) ? 'face-selection active' : 'face-selection'} aria-live="polite">{selectedCadEdge ? <><b>Kante {selectedCadEdge.edgeId + 1} ausgewählt</b><span>Kurventyp: {selectedCadEdge.curveType}</span><span>Exakte Kantenlänge: {selectedCadEdge.length.toFixed(3)} mm</span><span>Richtung: X {selectedCadEdge.direction[0].toFixed(3)} · Y {selectedCadEdge.direction[1].toFixed(3)} · Z {selectedCadEdge.direction[2].toFixed(3)}</span><span>Start: ({selectedCadEdge.start.map((v) => v.toFixed(2)).join(', ')}) mm</span><span>Ende: ({selectedCadEdge.end.map((v) => v.toFixed(2)).join(', ')}) mm</span>{params.kind === 'box' && selectedCadEdge.curveType === 'LINE' && <><label className="field-label">Neue Kantenlänge (mm)<input type="number" min="0.1" max="2000" step="0.1" value={edgeTargetLength} placeholder={selectedCadEdge.length.toFixed(2)} onChange={(event) => setEdgeTargetLength(event.target.value)} /></label><button className="tool face-color-toggle" disabled={!edgeTargetLength || busy} onClick={applySelectedEdgeLength}>Maß übernehmen und Quader neu berechnen</button></>}<button className="tool face-color-toggle" onClick={() => setShowEdgeColorPicker((value) => !value)}>{showEdgeColorPicker ? 'Farbwahl schließen' : 'Farbe dieser Kante ändern?'}</button>{showEdgeColorPicker && <label className="face-color-control">Neue Kantenfarbe<input type="color" value={selectedEdgeColor} onChange={(event) => { setSelectedEdgeColor(event.target.value); if (selectedEdgeMeshRef.current) (selectedEdgeMeshRef.current.material as THREE.LineBasicMaterial).color.set(event.target.value); }} /></label>}<small>Die Länge stammt direkt aus der OpenCascade-Kante. Bei gekrümmten Kanten ist die Richtung die Sehne zwischen Start- und Endpunkt.</small></> : selectedCadFace ? <><b>Fläche {selectedCadFace.faceId + 1} ausgewählt</b><span>Flächentyp: {selectedCadFace.surfaceType}</span><span>Fläche: {selectedCadFace.area.toFixed(2)} mm²</span><span>Achsenrichtung / Normale: X {selectedCadFace.normal[0].toFixed(2)} · Y {selectedCadFace.normal[1].toFixed(2)} · Z {selectedCadFace.normal[2].toFixed(2)}</span><span>Ausdehnung: X {selectedCadFace.dimensions[0].toFixed(2)} · Y {selectedCadFace.dimensions[1].toFixed(2)} · Z {selectedCadFace.dimensions[2].toFixed(2)} mm</span><button className="tool face-color-toggle" onClick={() => setShowFaceColorPicker((value) => !value)}>{showFaceColorPicker ? 'Farbwahl schließen' : 'Farbe dieser Fläche ändern?'}</button>{showFaceColorPicker && <label className="face-color-control">Neue Flächenfarbe<input type="color" value={selectedFaceColor} onChange={(event) => { selectedFaceColorRef.current = event.target.value; setSelectedFaceColor(event.target.value); if (selectedFaceMeshRef.current) (selectedFaceMeshRef.current.material as THREE.MeshStandardMaterial).color.set(event.target.value); }} /></label>}<small>Die Flächennormale zeigt die Ausrichtung. Die Ausdehnung ist die räumliche Bounding-Box, keine einzelne Kantenlänge.</small></> : <span>{cadEdges?.length ? `${cadEdges.length} echte OpenCascade-Kanten und ${cadFaces?.length ?? 0} Flächen · Klicke eine Kante oder Fläche an.` : cadFaces?.length ? `${cadFaces.length} echte OpenCascade-Flächen · Klicke eine Fläche an.` : 'Keine B-Rep-Topologie verfügbar.'}</span>}</div></div>
      </section>
      <aside className={`panel info-panel ${activePage === 'import' ? '' : 'panel-hidden'}`}>
        <p className="eyebrow">DATEIEN · IMPORT</p>
        <h2>Modell importieren</h2>
        <p className="small-note">Datei auswählen oder per Drag & Drop in den 3D-Arbeitsbereich ziehen.</p>
        <input ref={importInputRef} type="file" accept={SUPPORTED_IMPORT_ACCEPT} hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.currentTarget.value = ''; }} />
        <button className="tool ai-action" onClick={() => importInputRef.current?.click()}>Datei auswählen</button>
        <p className="small-note" role="status">{importStatus}</p>
        <div className="import-format-groups">{(['3d-mesh','cad-exchange','2d-vector','image-reference'] as const).map((category) => <div className="import-format-group" key={category}><b>{category === '3d-mesh' ? '3D-Modelle' : category === 'cad-exchange' ? 'CAD-Austausch' : category === '2d-vector' ? '2D-Zeichnungen' : 'Bildvorlagen'}</b><div>{IMPORT_FORMATS.filter((format) => format.category === category).map((format) => <span className={format.status === 'supported' ? 'import-format supported' : 'import-format planned'} key={format.extension} title={format.description}>{format.label}{format.status === 'supported' ? ' ✓' : ' · geplant'}</span>)}</div></div>)}</div><p className="small-note">Grün markierte Formate sind direkt importierbar. Geplante Formate werden bereits erkannt, benötigen aber noch ihren eigenen Importer. Importierte Meshes und Bilder sind derzeit Vorschau-/Referenzdaten, keine automatisch parametrischen B-Rep-Körper.</p>
      <div className="section-rule" /><p className="eyebrow">MODELLINFORMATIONEN</p><h2>Aktive Funktionen</h2><ul><li>OpenCascade / Replicad als echter CAD-Kern</li><li>Parametrische Grundkörper: Quader, Zylinder, Kugel und 2D-Skizzen</li><li>Geschlossene 2D-Profile mit echter 3D-Extrusion</li><li>Zweiter Körper mit boolescher Vereinigung, Differenz und Schnittmenge</li><li>Abrundung und Fase an geeigneten Kanten von Quadern, Zylindern und extrudierten Profilen</li><li>Bis zu 32 frei positionierte Durchgangsbohrungen</li><li>ISO-Metrik-Außen- und Innengewinde M3 bis M12 als echte Helix</li><li>Durchgangs- und Sacklochbohrungen mit einstellbarer Tiefe</li><li>Hohlkörper mit einstellbarer Wand-, Boden- und Deckelstärke</li><li>Automatische Prüfung von Randabständen und Überschneidungen</li><li>Interaktive 3D-Vorschau mit Drehen und Zoomen</li><li>STL-, STEP- und 3MF-Export für den 3D-Druck</li></ul><div className="note">Die Geometrie wird im Web Worker berechnet. Bohrungen werden als echte boolesche Volumenoperationen erzeugt.</div><div className="note warning">Sacklochgewinde, Der Baugruppen-Editor unterstützt mehrere positionierte Einzelteile und getrennte Druckkörper. Mechanische Passungen und Gewinde müssen zusätzlich konstruktiv definiert und geprüft werden.</div></aside>
    </div>
  </main>;
}
