import { useEffect, useRef, useState } from 'react';
import { KernelClient } from './kernelClient';
import type { CadKernelStatus, PrimitiveKind } from './kernelTypes';
const names: Record<PrimitiveKind, string> = { box: 'Quader', cylinder: 'Zylinder', sphere: 'Kugel' };
export default function App() {
  const client = useRef<KernelClient | null>(null);
  const [kind, setKind] = useState<PrimitiveKind>('box');
  const [status, setStatus] = useState<CadKernelStatus>('not-initialized');
  const [message, setMessage] = useState('OpenCascade wird geladen …');
  const [busy, setBusy] = useState(false);
  const [stl, setStl] = useState<Blob | null>(null);
  const [width, setWidth] = useState(40); const [depth, setDepth] = useState(30); const [height, setHeight] = useState(20); const [diameter, setDiameter] = useState(30);
  useEffect(() => { const c = new KernelClient((s, m) => { setStatus(s); setMessage(m); }); client.current = c; c.initialize().catch(e => { setStatus('error'); setMessage(e.message); }); return () => c.dispose(); }, []);
  async function create() {
    if (!client.current || status !== 'ready') return;
    setBusy(true); setStl(null);
    try { const result = await client.current.createPrimitive({ kind, width, depth, height, diameter }); if (result.type === 'primitive-result') setStl(new Blob([result.stl], { type: 'model/stl' })); setMessage(result.message); }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  function download() { if (!stl) return; const url = URL.createObjectURL(stl); const a = document.createElement('a'); a.href = url; a.download = `anycube-${kind}-occt.stl`; a.click(); URL.revokeObjectURL(url); }
  return <main className="app-shell"><header className="topbar"><div className="brand"><span className="brand-mark">A</span><span>ANYCUBE <small>CAD STUDIO</small></span></div><span className={`status ${status}`}><i />{status === 'ready' ? 'OpenCascade bereit' : status === 'error' ? 'Kernel-Fehler' : 'Initialisierung'}</span></header>
    <div className="workspace"><aside className="panel"><p className="eyebrow">ECHTER CAD-KERN</p><h2>Grundkörper</h2>{(Object.keys(names) as PrimitiveKind[]).map(shape => <button key={shape} className={`tool ${kind === shape ? 'active' : ''}`} onClick={() => setKind(shape)}>{names[shape]}</button>)}
      <label className="field-label">Breite (mm)<input type="number" min="1" value={width} onChange={e => setWidth(+e.target.value)} /></label><label className="field-label">Tiefe (mm)<input type="number" min="1" value={depth} onChange={e => setDepth(+e.target.value)} /></label><label className="field-label">Höhe (mm)<input type="number" min="1" value={height} onChange={e => setHeight(+e.target.value)} /></label><label className="field-label">Durchmesser (mm)<input type="number" min="1" value={diameter} onChange={e => setDiameter(+e.target.value)} /></label>
      <button className="primary" disabled={status !== 'ready' || busy} onClick={create}>{busy ? 'Berechne …' : 'CAD-Geometrie berechnen'}</button>{stl && <button className="tool active" onClick={download}>STL herunterladen</button>}</aside>
      <section className="viewport"><div className="viewport-head"><b>{names[kind]}</b><span>OpenCascade / Replicad</span></div><div className="placeholder"><div className="wire-cube">◇</div><h1>{stl ? 'Volumenkörper berechnet' : 'CAD-Kern-Test'}</h1><p>Die Geometrie wird im Web Worker mit OpenCascade berechnet – nicht nur als Three.js-Vorschau gezeichnet.</p></div><div className="message"><b>Systemstatus</b><p>{message}</p></div></section>
      <aside className="panel"><p className="eyebrow">MIGRATIONSSTATUS</p><h2>Was jetzt aktiv ist</h2><ul><li>OpenCascade WebAssembly wird geladen</li><li>Replicad erzeugt echte B-Rep-Volumenkörper</li><li>Berechnung läuft im Web Worker</li><li>STL wird aus dem CAD-Körper exportiert</li><li>Alte Oberfläche bleibt unter index.html erhalten</li></ul><div className="note">Diese Testoberfläche erreichst du über <code>/kernel.html</code>. Die bisherige Hauptseite bleibt unverändert.</div></aside></div></main>;
}
