import { useEffect, useState, type PropsWithChildren, type FormEvent, type CSSProperties } from 'react';

const SUPABASE_URL = 'https://wuvwqbkwwnzqoejkrlhl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_yDwyd0E8cmUB6nm6g5vnqQ_2A-unDUS';
const SESSION_KEY = 'anycube.auth.session.v1';

type Session = { access_token: string; refresh_token: string; expires_at?: number; user?: { email?: string } };

async function authRequest(path: string, body: unknown) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.msg || data.message || data.error_description || 'Anmeldung fehlgeschlagen.');
  return data;
}

function saveSession(session: Session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export default function AuthGate({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    const restore = async () => {
      try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return;
        const old = JSON.parse(raw) as Session;
        let current = old;
        if (old.expires_at && old.expires_at * 1000 < Date.now() + 30_000) {
          const refreshed = await authRequest('token?grant_type=refresh_token', { refresh_token: old.refresh_token });
          current = { ...refreshed, expires_at: Math.floor(Date.now() / 1000) + (refreshed.expires_in || 3600) } as Session;
          saveSession(current);
        }
        const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
          headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${current.access_token}` },
        });
        if (!response.ok) throw new Error('Sitzung abgelaufen');
        current.user = await response.json();
        if (active) setSession(current);
      } catch {
        localStorage.removeItem(SESSION_KEY);
      } finally {
        if (active) setChecking(false);
      }
    };
    void restore();
    return () => { active = false; };
  }, []);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await authRequest('token?grant_type=password', { email: email.trim(), password });
      const next = { ...result, expires_at: Math.floor(Date.now() / 1000) + (result.expires_in || 3600) } as Session;
      saveSession(next); setSession(next); setPassword('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Anmeldung fehlgeschlagen.');
    } finally { setBusy(false); }
  };

  const resetPassword = async () => {
    if (!email.trim()) { setError('Bitte zuerst deine E-Mail-Adresse eingeben.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await authRequest('recover', { email: email.trim(), redirect_to: window.location.origin });
      setNotice('Wenn ein Konto zu dieser Adresse existiert, wurde eine E-Mail zum Zurücksetzen versendet.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Anfrage fehlgeschlagen.'); }
    finally { setBusy(false); }
  };

  const signOut = async () => {
    const current = session;
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    if (current?.access_token) {
      try { await fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${current.access_token}` } }); } catch { /* local sign-out remains effective */ }
    }
  };

  if (checking) return <div style={styles.page}><div style={styles.card}>Anmeldung wird geprüft …</div></div>;

  if (session) return <div style={{ minHeight: '100vh' }}>
    <div style={styles.sessionBar}>
      <span>Angemeldet{session.user?.email ? `: ${session.user.email}` : ''}</span>
      <button style={styles.logout} onClick={() => void signOut()}>Abmelden</button>
    </div>
    {children}
  </div>;

  return <main className="anycube-login-page" style={styles.page}>
    <div style={styles.loginShell}>
      <header className="anycube-login-header" style={styles.loginHeader}>
        <div style={styles.brandLockup}><div style={styles.mark}>A</div><div><div style={styles.brandName}>ANYCUBE</div><div style={styles.brandSub}>CAD STUDIO</div></div></div>
        <div className="anycube-login-secure" style={styles.securePill}><span style={styles.secureDot} /> GESCHÜTZTER ZUGANG</div>
      </header>
      <div className="anycube-login-grid" style={styles.loginGrid}>
        <section className="anycube-login-hero" style={styles.hero}>
          <div style={styles.heroEyebrow}>DIGITAL DESIGN WORKSPACE</div>
          <h1 style={styles.heroTitle}>Ideen werden<br/><span style={styles.heroAccent}>zu Realität.</span></h1>
          <p style={styles.heroText}>Dein Raum für präzise Konstruktion, kreative Formen und intelligente 3D-Entwicklung.</p>
          <div className="anycube-login-preview" style={styles.preview}>
            <div style={styles.previewGlow} />
            <div style={styles.wireShape}><div style={styles.wireShapeInner} /><div style={styles.wireShapeCore} /></div>
            <div style={styles.previewLabel}><span>01 / WORKSPACE</span><b>3D · CAD · CREATE</b></div>
          </div>
          <div style={styles.heroFoot}><span>ENTWERFEN</span><i /> <span>KONSTRUIEREN</span><i /> <span>ERSCHAFFEN</span></div>
        </section>
        <form className="anycube-login-card" onSubmit={signIn} style={styles.card}>
          <div style={styles.formTopline}>DEIN PERSÖNLICHER ARBEITSBEREICH</div>
          <h2 style={styles.heading}>Schön, dass du da bist.</h2>
          <p style={styles.sub}>Melde dich mit deinem Konto an, um Anycube zu öffnen.</p>
          <label style={styles.label}>E-Mail-Adresse
            <input style={styles.input} type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@beispiel.de" />
          </label>
          <label style={styles.label}>Passwort
            <input style={styles.input} type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Dein Passwort" />
          </label>
          {error && <p role="alert" style={styles.error}>{error}</p>}
          {notice && <p role="status" style={styles.notice}>{notice}</p>}
          <button type="submit" disabled={busy} style={styles.submit}>{busy ? 'Anmeldung läuft …' : 'Anmelden  →'}</button>
          <button type="button" disabled={busy} style={styles.reset} onClick={() => void resetPassword()}>Passwort vergessen?</button>
          <div style={styles.formDivider} />
          <p style={styles.foot}><span>▣</span> Deine Verbindung ist verschlüsselt und geschützt.</p>
        </form>
      </div>
      <footer className="anycube-login-footer" style={styles.loginFooter}><span>ANYCUBE CAD STUDIO</span><span>DESIGNED TO BUILD WHAT'S NEXT</span></footer>
    </div>
  </main>;
}

const styles: Record<string, CSSProperties> = {
  page: { minHeight:'100vh', display:'grid', placeItems:'center', padding:'28px 20px', boxSizing:'border-box', background:'radial-gradient(ellipse at 18% 12%, #183b40 0, transparent 38%), radial-gradient(ellipse at 88% 85%, #1b2b3c 0, transparent 42%), #0b1117', color:'#edf5f5', fontFamily:'Inter,system-ui,sans-serif' },
  loginShell: { width:'100%', maxWidth:1040, margin:'auto' },
  loginHeader: { display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:26, padding:'0 4px' },
  brandLockup: { display:'flex', alignItems:'center', gap:12 },
  mark: { width:42, height:42, display:'grid', placeItems:'center', borderRadius:12, background:'linear-gradient(145deg,#5de0c9,#168b83)', color:'#071715', fontWeight:950, fontSize:25, boxShadow:'0 8px 28px #23b6a044' },
  brandName: { fontSize:15, fontWeight:900, letterSpacing:3 },
  brandSub: { color:'#6fcabb', fontSize:9, fontWeight:800, letterSpacing:3.2, marginTop:3 },
  securePill: { display:'flex', alignItems:'center', gap:8, padding:'8px 12px', border:'1px solid #28434a', borderRadius:30, color:'#a9c5c6', fontSize:9, letterSpacing:1.2, fontWeight:800 },
  secureDot: { width:7, height:7, borderRadius:8, background:'#55d5b8', boxShadow:'0 0 12px #55d5b8' },
  loginGrid: { display:'grid', gridTemplateColumns:'minmax(0,1.08fr) minmax(330px,.82fr)', gap:24, alignItems:'stretch' },
  hero: { position:'relative', overflow:'hidden', minHeight:530, padding:'48px 44px 30px', border:'1px solid #263d43', borderRadius:22, background:'linear-gradient(145deg,#14272d 0%,#101b25 58%,#14202b 100%)', boxShadow:'0 28px 90px #0005' },
  heroEyebrow: { color:'#6dd6c2', fontSize:10, letterSpacing:2.4, fontWeight:850 },
  heroTitle: { position:'relative', zIndex:1, margin:'22px 0 14px', fontSize:'clamp(38px,5vw,58px)', lineHeight:1.02, letterSpacing:-2.5, fontWeight:850 },
  heroAccent: { color:'#63d4c0' },
  heroText: { position:'relative', zIndex:1, maxWidth:390, color:'#a8bbc0', fontSize:14, lineHeight:1.75, margin:0 },
  preview: { position:'relative', height:205, marginTop:24, borderRadius:15, border:'1px solid #29454b', overflow:'hidden', background:'linear-gradient(135deg,#10232a,#172c36 60%,#0d1a22)' },
  previewGlow: { position:'absolute', width:260, height:180, left:'50%', top:'50%', transform:'translate(-50%,-50%)', background:'radial-gradient(ellipse,#32bca344,transparent 68%)', filter:'blur(12px)' },
  wireShape: { position:'absolute', width:150, height:150, left:'50%', top:'46%', transform:'translate(-50%,-50%) rotate(-18deg)', border:'2px solid #68d9c6', borderRadius:34, boxShadow:'0 0 25px #45cbb455,inset 0 0 25px #45cbb422' },
  wireShapeInner: { position:'absolute', inset:17, border:'1px solid #4bb7ad', borderRadius:24, transform:'rotate(28deg)' },
  wireShapeCore: { position:'absolute', inset:42, border:'1px solid #a1e9d8', borderRadius:13, transform:'rotate(45deg)', background:'#51cdb515' },
  previewLabel: { position:'absolute', left:16, right:16, bottom:13, display:'flex', justifyContent:'space-between', color:'#779b9d', fontSize:8, letterSpacing:1.4 },
  previewLabelB: { color:'#bce9df' },
  heroFoot: { display:'flex', alignItems:'center', gap:10, marginTop:22, color:'#759397', fontSize:8, letterSpacing:1.4, fontWeight:800 },
  card: { width:'100%', boxSizing:'border-box', display:'flex', flexDirection:'column', justifyContent:'center', padding:'42px 36px', border:'1px solid #2b3e49', borderRadius:22, background:'linear-gradient(155deg,#1b2933,#131e27)', boxShadow:'0 28px 90px #0006' },
  formTopline: { color:'#65cdbb', fontSize:9, letterSpacing:1.7, fontWeight:850 },
  heading: { margin:'15px 0 8px', fontSize:27, lineHeight:1.15, letterSpacing:-.8, color:'#f0f7f6' },
  sub: { margin:'0 0 30px', color:'#9fb2ba', lineHeight:1.6, fontSize:13 },
  label: { display:'grid', gap:9, marginBottom:19, color:'#d7e3e5', fontSize:12, fontWeight:700 },
  input: { width:'100%', boxSizing:'border-box', padding:'14px 15px', borderRadius:9, border:'1px solid #3b505b', background:'#0d171e', color:'#f5f8fa', fontSize:15, outlineColor:'#45b6a7' },
  submit: { width:'100%', border:0, borderRadius:9, padding:15, marginTop:7, background:'linear-gradient(100deg,#43cbb4,#2aa994)', color:'#071714', fontWeight:900, fontSize:14, cursor:'pointer', boxShadow:'0 8px 24px #2db69a30' },
  reset: { display:'block', margin:'18px auto 0', border:0, background:'transparent', color:'#83d9cb', cursor:'pointer', fontSize:12, fontWeight:650 },
  error: { padding:11, borderRadius:8, background:'#512b30', color:'#ffd9dd', fontSize:13 },
  notice: { padding:11, borderRadius:8, background:'#1e443e', color:'#c9fff3', fontSize:13 },
  formDivider: { height:1, background:'#2b3d46', marginTop:28 },
  foot: { display:'flex', alignItems:'center', justifyContent:'center', gap:8, margin:'15px 0 0', color:'#82979e', textAlign:'center', fontSize:10 },
  loginFooter: { display:'flex', justifyContent:'space-between', gap:12, padding:'17px 5px 0', color:'#60777e', fontSize:8, letterSpacing:1.5, fontWeight:800 },
  sessionBar: { display:'flex', justifyContent:'flex-end', alignItems:'center', gap:14, padding:'9px 16px', background:'#0c141b', color:'#c4d2d9', font:'12px system-ui,sans-serif' },
  logout: { border:'1px solid #52636d', borderRadius:7, background:'#1b2933', color:'#edf4f6', padding:'7px 12px', cursor:'pointer' },
};

