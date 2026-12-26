import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { KernelClient } from './kernelClient';
import type { CadKernelStatus, EdgeTreatment, PrimitiveKind, PrimitiveParameters } from './kernelTypes';

const names: Record<PrimitiveKind, string> = { box: 'Quader', cylinder: 'Zylinder', sphere: 'Kugel' };
const initial: PrimitiveParameters = {
  kind: 'box', width: 40, depth: 30, height: 20, diameter: 30,
  edgeTreatment: 'none', edgeAmount: 2, holeEnabled: false, holeDiameter: 6,
};

export default function App() {
  const client = useRef<KernelClient | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshRef = useRef<THREE.Mesh | null>(null);
  const [params, setParams] = useState<PrimitiveParameters>(initial);
  const [status, setStatus] = useState<CadKernelStatus>('not-initialized');
  const [message, setMessage] = useState('OpenCascade wird geladen …');
  const [busy, setBusy] = useState(false);
  const [stl, setStl] = useState<ArrayBuffer | null>(null);
  const [step, setStep] = useState<ArrayBuffer | null>(null);
  const [builtParams, setBuiltParams] = useState<PrimitiveParameters | null>(null);
  const modelOutOfDate = builtParams !== null && JSON.stringify(builtParams) !== JSON.stringify(params);

  useEffect(() => {
    const c = new KernelClient((next, text) => { setStatus(next); setMessage(text); });
    client.current = c;
    c.initialize().catch((error) => { setStatus('error'); setMessage(error instanceof Error ? error.message : String(error)); });
    return () => { c.dispose(); client.current = null; };
  }, []);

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
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controlsRef.current = controls;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x263442, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(80, 120, 100);
    scene.add(key);
    const grid = new THREE.GridHelper(240, 24, 0x536575, 0x293a49);
    scene.add(grid);
    const axes = new THREE.AxesHelper(55);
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
      renderer.dispose();
      if (meshRef.current) {
        meshRef.current.geometry.dispose();
        (meshRef.current.material as THREE.Material).dispose();
      }
      host.removeChild(renderer.domElement);
      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      controlsRef.current = null;
      meshRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!stl || !sceneRef.current || !cameraRef.current || !controlsRef.current) return;
    const loader = new STLLoader();
    const geometry = loader.parse(stl.slice(0));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    if (meshRef.current) {
      sceneRef.current.remove(meshRef.current);
      meshRef.current.geometry.dispose();
      (meshRef.current.material as THREE.Material).dispose();
    }
    const material = new THREE.MeshStandardMaterial({ color: '#91cbd4', metalness: 0.18, roughness: 0.42 });
    const mesh = new THREE.Mesh(geometry, material);
    geometry.computeBoundingSphere();
    const center = geometry.boundingSphere?.center ?? new THREE.Vector3();
    mesh.position.sub(center);
    meshRef.current = mesh;
    sceneRef.current.add(mesh);
    const radius = Math.max(geometry.boundingSphere?.radius ?? 50, 10);
    cameraRef.current.position.set(radius * 2.2, radius * 1.8, radius * 2.4);
    cameraRef.current.near = Math.max(radius / 100, 0.01);
    cameraRef.current.far = radius * 100;
    cameraRef.current.updateProjectionMatrix();
    controlsRef.current.target.set(0, 0, 0);
    controlsRef.current.update();
  }, [stl]);

  const update = useCallback(<K extends keyof PrimitiveParameters,>(key: K, value: PrimitiveParameters[K]) => {
    setParams((current) => ({ ...current, [key]: value }));
  }, []);

  const create = async () => {
    if (!client.current || status !== 'ready' || busy) return;
    setBusy(true);
    setMessage('OpenCascade berechnet den Volumenkörper …');
    try {
      const result = await client.current.createPrimitive(params);
      if (result.type === 'primitive-result') {
        setStl(result.stl);
        setStep(result.step);
        setBuiltParams({ ...params });
        setMessage(result.message);
      } else {
        setMessage(result.message);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const download = (data: ArrayBuffer | null, extension: 'stl' | 'step') => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([data], { type: extension === 'stl' ? 'model/stl' : 'application/step' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `anycube-${params.kind}.${extension}`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const canEditEdges = params.kind !== 'sphere';
  const canCreate = status === 'ready' && !busy;

  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="./" aria-label="Zur bisherigen Anycube-Oberfläche"><span className="brand-mark">A</span><span>ANYCUBE <small>CAD STUDIO · KERNEL 1.1</small></span></a>
      <div className="top-actions"><span className={`status ${status}`}><i />{status === 'ready' ? 'OpenCascade bereit' : status === 'error' ? 'Kernel-Fehler' : 'Initialisierung'}</span><a className="button button-quiet" href="./">Zur bisherigen Oberfläche</a></div>
    </header>
    <div className="workspace">
      <aside className="panel">
        <p className="eyebrow">PARAMETRISCHES MODELL</p><h2>Grundkörper</h2>
        {(Object.keys(names) as PrimitiveKind[]).map((shape) => <button key={shape} className={`tool ${params.kind === shape ? 'active' : ''}`} onClick={() => { update('kind', shape); if (shape === 'sphere') update('edgeTreatment', 'none'); }}>{names[shape]}</button>)}
        {params.kind === 'box' ? <>
          <label className="field-label">Breite X (mm)<input type="number" min="1" max="2000" value={params.width} onChange={(e) => update('width', Number(e.target.value))} /></label>
          <label className="field-label">Tiefe Y (mm)<input type="number" min="1" max="2000" value={params.depth} onChange={(e) => update('depth', Number(e.target.value))} /></label>
          <label className="field-label">Höhe Z (mm)<input type="number" min="1" max="2000" value={params.height} onChange={(e) => update('height', Number(e.target.value))} /></label>
        </> : params.kind === 'cylinder' ? <>
          <label className="field-label">Durchmesser (mm)<input type="number" min="1" max="2000" value={params.diameter} onChange={(e) => update('diameter', Number(e.target.value))} /></label>
          <label className="field-label">Höhe (mm)<input type="number" min="1" max="2000" value={params.height} onChange={(e) => update('height', Number(e.target.value))} /></label>
        </> : <label className="field-label">Durchmesser (mm)<input type="number" min="1" max="2000" value={params.diameter} onChange={(e) => update('diameter', Number(e.target.value))} /></label>}
        <div className="section-rule" /><p className="eyebrow">KANTENBEARBEITUNG</p>
        <label className="field-label">Bearbeitung<select value={params.edgeTreatment} disabled={!canEditEdges} onChange={(e) => update('edgeTreatment', e.target.value as EdgeTreatment)}><option value="none">Keine</option><option value="fillet">Abrundung</option><option value="chamfer">Fase</option></select></label>
        {params.edgeTreatment !== 'none' && <label className="field-label">Radius / Fasenmaß (mm)<input type="number" min="0.1" step="0.1" value={params.edgeAmount} onChange={(e) => update('edgeAmount', Number(e.target.value))} /></label>}
        {!canEditEdges && <p className="small-note">Eine Kugel hat keine scharfen Kanten zum Abrunden oder Anfasen.</p>}
        <div className="section-rule" /><p className="eyebrow">BOHRUNG</p>
        <label className="check-row"><input type="checkbox" checked={params.holeEnabled} onChange={(e) => update('holeEnabled', e.target.checked)} /> Zentrale Durchgangsbohrung</label>
        {params.holeEnabled && <label className="field-label">Bohrungsdurchmesser (mm)<input type="number" min="0.5" step="0.5" value={params.holeDiameter} onChange={(e) => update('holeDiameter', Number(e.target.value))} /></label>}
        <button className="primary" disabled={!canCreate} onClick={create}>{busy ? 'Berechne …' : '3D-Modell berechnen'}</button>
        <div className="export-row"><button className="tool" disabled={!stl || busy || modelOutOfDate} onClick={() => download(stl, 'stl')}>STL</button><button className="tool" disabled={!step || busy || modelOutOfDate} onClick={() => download(step, 'step')}>STEP</button></div>
      </aside>
      <section className="viewport-panel">
        <div className="viewport-head"><div><b>{names[params.kind]}</b><span> · OpenCascade B-Rep</span></div><span className="unit-tag">{modelOutOfDate ? 'Änderungen noch nicht berechnet' : 'Einheit: mm'}</span></div>
        <div className="viewport" ref={viewportRef}><div className="viewport-label">3D-MODELL · DREHEN / ZOOMEN MIT MAUS ODER TOUCH</div>{!stl && <div className="empty-overlay"><div className="wire-cube">◇</div><h1>Dein CAD-Arbeitsbereich</h1><p>Maße festlegen und „3D-Modell berechnen“ wählen.</p></div>}</div>
        <div className="message"><b>CAD-Systemstatus</b><p aria-live="polite">{modelOutOfDate ? 'Die Parameter wurden geändert. Bitte das Modell neu berechnen, bevor du STL oder STEP exportierst.' : message}</p></div>
      </section>
      <aside className="panel info-panel"><p className="eyebrow">MODELLINFORMATIONEN</p><h2>Aktive Funktionen</h2><ul><li>OpenCascade / Replicad als echter CAD-Kern</li><li>Parametrische Grundkörper: Quader, Zylinder, Kugel</li><li>Abrundung und Fase an geeigneten Kanten</li><li>Zentrale Durchgangsbohrung als echte Boolesche Operation</li><li>Interaktive 3D-Vorschau mit Drehen und Zoomen</li><li>STL- und STEP-Export</li></ul><div className="note">Die Geometrie wird im Web Worker berechnet. Die bisherige Hauptoberfläche bleibt unverändert und ist über „Zur bisherigen Oberfläche“ erreichbar.</div><div className="note warning">Gewinde, freie Bohrungspositionen, Wandstärken und 3MF-Export folgen nach dem erfolgreichen Integrationstest.</div></aside>
    </div>
  </main>;
}
