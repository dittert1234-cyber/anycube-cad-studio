import { useEffect, useState } from 'react';
import { KernelClient } from './kernelClient';
import type { CadKernelStatus, PrimitiveKind } from './kernelTypes';

const names: Record<PrimitiveKind, string> = { box: 'Quader', cylinder: 'Zylinder', sphere: 'Kugel' };
export default function App() {
  const [kind, setKind] = useState<PrimitiveKind>('box');
  const [status, setStatus] = useState<CadKernelStatus>('not-initialized');
  const [message, setMessage] = useState('Neue Projektbasis – CAD-Kern noch nicht initialisiert.');

  useEffect(() => {
    const client = new KernelClient((next, text) => { setStatus(next); setMessage(text); });
    void client.initialize();
    return () => client.dispose();
  }, []);

  return <main className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">A</span><span>ANYCUBE <small>CAD STUDIO</small></span></div><span className={`status ${status}`}><i />{status === 'ready' ? 'CAD-Kern bereit' : status === 'error' ? 'CAD-Kern offen' : 'Initialisierung'}</span></header>
    <div className="workspace">
      <aside className="panel"><p className="eyebrow">WERKZEUGE</p><h2>Grundkörper</h2>
        {(Object.keys(names) as PrimitiveKind[]).map((shape) => <button key={shape} className={`tool ${kind === shape ? 'active' : ''}`} onClick={() => setKind(shape)}>{names[shape]}</button>)}
        <div className="note"><b>Migrationsstand 1.0.0</b><p>Die neue React-/TypeScript-Struktur und die CAD-Worker-Schnittstelle sind angelegt. Die bisherige Version 0.9.0 bleibt vollständig im Ordner <code>legacy-v0.9.0</code> erhalten.</p></div>
      </aside>
      <section className="viewport"><div className="viewport-head"><b>{names[kind]}</b><span>CAD-Kern-Migration</span></div><div className="placeholder"><div className="wire-cube">◇</div><h1>Neue CAD-Architektur</h1><p>Die echte OpenCascade-Geometrie wird im nächsten Schritt angeschlossen.</p></div><div className="message"><b>Systemstatus</b><p>{message}</p></div></section>
      <aside className="panel"><p className="eyebrow">PROJEKT</p><h2>Technische Basis</h2><ul><li>React + TypeScript</li><li>Vite als Build-System</li><li>Three.js für die 3D-Ansicht (vorgesehen)</li><li>Replicad 1.2.2</li><li>OpenCascade.js / WebAssembly</li><li>CAD-Berechnung im Web Worker</li></ul><div className="note warning">Diese Zwischenversion ist noch nicht der Ersatz für die produktive 0.9.0. Sie dient als separate Migrationsbasis.</div></aside>
    </div>
  </main>;
}
