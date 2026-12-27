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

  return <main style={styles.page}>
    <form onSubmit={signIn} style={styles.card}>
      <div style={styles.mark}>A</div>
      <div style={styles.kicker}>ANYCUBE CAD STUDIO</div>
      <h1 style={styles.heading}>Willkommen zurück</h1>
      <p style={styles.sub}>Melde dich an, um deinen geschützten CAD-Arbeitsbereich zu öffnen.</p>
      <label style={styles.label}>E-Mail-Adresse
        <input style={styles.input} type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@beispiel.de" />
      </label>
      <label style={styles.label}>Passwort
        <input style={styles.input} type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Dein Passwort" />
      </label>
      {error && <p role="alert" style={styles.error}>{error}</p>}
      {notice && <p role="status" style={styles.notice}>{notice}</p>}
      <button type="submit" disabled={busy} style={styles.submit}>{busy ? 'Anmeldung läuft …' : 'Sicher anmelden'}</button>
      <button type="button" disabled={busy} style={styles.reset} onClick={() => void resetPassword()}>Passwort vergessen?</button>
      <p style={styles.foot}>Geschützter Zugang · Anmeldung über Supabase</p>
    </form>
  </main>;
}

const styles: Record<string, CSSProperties> = {
  page: { minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, boxSizing: 'border-box', background: 'radial-gradient(circle at 50% 0%, #243746 0, #111820 48%, #0b1118 100%)', color: '#edf4f6', fontFamily: 'Inter, system-ui, sans-serif' },
  card: { width: '100%', maxWidth: 410, boxSizing: 'border-box', padding: 32, border: '1px solid #344653', borderRadius: 18, background: '#17232d', boxShadow: '0 24px 80px #0008' },
  mark: { width: 48, height: 48, display: 'grid', placeItems: 'center', borderRadius: 13, background: '#2a9d8f', color: '#081514', fontWeight: 900, fontSize: 26, marginBottom: 22 },
  kicker: { color: '#7fcfc3', letterSpacing: 2, fontSize: 11, fontWeight: 800 },
  heading: { margin: '10px 0 8px', fontSize: 27, letterSpacing: -0.8 },
  sub: { margin: '0 0 26px', color: '#aabac4', lineHeight: 1.55, fontSize: 14 },
  label: { display: 'grid', gap: 8, marginBottom: 17, color: '#dce6eb', fontSize: 13, fontWeight: 650 },
  input: { width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 9, border: '1px solid #425563', background: '#0e171f', color: '#f5f8fa', fontSize: 15, outlineColor: '#45b6a7' },
  submit: { width: '100%', border: 0, borderRadius: 9, padding: 14, marginTop: 6, background: '#39b6a4', color: '#071411', fontWeight: 800, fontSize: 15, cursor: 'pointer' },
  reset: { display: 'block', margin: '15px auto 0', border: 0, background: 'transparent', color: '#91d8ce', cursor: 'pointer', fontSize: 13 },
  error: { padding: 11, borderRadius: 8, background: '#512b30', color: '#ffd9dd', fontSize: 13 },
  notice: { padding: 11, borderRadius: 8, background: '#1e443e', color: '#c9fff3', fontSize: 13 },
  foot: { borderTop: '1px solid #30414c', paddingTop: 17, margin: '23px 0 0', color: '#81939f', textAlign: 'center', fontSize: 11 },
  sessionBar: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 14, padding: '9px 16px', background: '#0c141b', color: '#c4d2d9', font: '12px system-ui, sans-serif' },
  logout: { border: '1px solid #52636d', borderRadius: 7, background: '#1b2933', color: '#edf4f6', padding: '7px 12px', cursor: 'pointer' },
};
