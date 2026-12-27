const SUPABASE_URL = 'https://wuvwqbkwwnzqoejkrlhl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_yDwyd0E8cmUB6nm6g5vnqQ_2A-unDUS';
const SESSION_KEY = 'anycube.auth.session.v1';
const PROJECT_KEY = 'anycube.cad.project.v1';

type CadSession = { access_token?: string };
export type CadDocument = {
  params: unknown;
  builtParams: unknown;
  figureJson: string;
  builtFigureJson: string | null;
  constructionType: string;
  construction: unknown;
};

function authHeaders(token: string) {
  return {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

function getToken() {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) throw new Error('Nicht angemeldet. Bitte erneut anmelden.');
  const session = JSON.parse(raw) as CadSession;
  if (!session.access_token) throw new Error('Die Anmeldung ist abgelaufen. Bitte erneut anmelden.');
  return session.access_token;
}

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...authHeaders(token), ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Supabase Fehler (HTTP ${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

export async function loadLatestCadProject(): Promise<{ id: string; name: string; document: CadDocument } | null> {
  const token = getToken();
  const rows = await request<Array<{ id: string; name: string; document: CadDocument }>>(
    'cad_projects?select=id,name,document&order=updated_at.desc&limit=1', token
  );
  const project = rows[0] ?? null;
  if (project) localStorage.setItem(PROJECT_KEY, project.id);
  else localStorage.removeItem(PROJECT_KEY);
  return project;
}

export async function saveCadProject(document: CadDocument): Promise<void> {
  const token = getToken();
  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` },
  });
  if (!userResponse.ok) throw new Error('Benutzer konnte nicht verifiziert werden. Bitte erneut anmelden.');
  const user = await userResponse.json() as { id: string };
  let projectId = localStorage.getItem(PROJECT_KEY);

  if (projectId) {
    await request(`cad_projects?id=eq.${encodeURIComponent(projectId)}`, token, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ document, updated_at: new Date().toISOString() }),
    });
    const verified = await request<Array<{ id: string }>>(`cad_projects?id=eq.${encodeURIComponent(projectId)}&select=id`, token);
    if (!verified.length) { localStorage.removeItem(PROJECT_KEY); return saveCadProject(document); }
  } else {
    const created = await request<Array<{ id: string }>>('cad_projects', token, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ user_id: user.id, name: 'Mein CAD-Projekt', document }),
    });
    projectId = created[0]?.id;
    if (!projectId) throw new Error('Supabase hat keine Projekt-ID zurückgegeben.');
    localStorage.setItem(PROJECT_KEY, projectId);
  }

  await request('cad_project_revisions', token, {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      project_id: projectId,
      user_id: user.id,
      document,
      revision_note: 'Automatische Speicherung',
    }),
  });
}
