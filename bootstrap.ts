// Keep a visible startup state and report module/runtime failures instead of leaving a blank page.
const root = document.getElementById('root');

function showStartupError(reason: unknown) {
  if (!root) return;
  const detail = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
  root.innerHTML = '';
  const panel = document.createElement('main');
  panel.style.cssText = 'min-height:100vh;display:grid;place-items:center;padding:24px;background:#0b1117;color:#eaf2f4;font:14px system-ui,sans-serif';
  const card = document.createElement('section');
  card.style.cssText = 'max-width:760px;width:100%;padding:28px;border:1px solid #34515d;border-radius:16px;background:#14232c;box-shadow:0 20px 70px #0006';
  const title = document.createElement('h1');
  title.textContent = 'Anycube CAD Studio konnte nicht starten';
  title.style.cssText = 'font-size:22px;margin:0 0 12px';
  const message = document.createElement('p');
  message.textContent = 'Beim Laden der Anwendung ist ein Fehler aufgetreten. Bitte sende diesen Fehlertext an den Support:';
  message.style.cssText = 'color:#b9cbd2;line-height:1.6';
  const output = document.createElement('pre');
  output.textContent = detail;
  output.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;padding:14px;border-radius:9px;background:#091319;color:#ffb4a9';
  const reload = document.createElement('button');
  reload.textContent = 'Seite neu laden';
  reload.style.cssText = 'margin-top:12px;padding:10px 16px;border:0;border-radius:8px;background:#2998a7;color:white;font-weight:700;cursor:pointer';
  reload.addEventListener('click', () => location.reload());
  card.append(title, message, output, reload);
  panel.append(card);
  root.append(panel);
}

window.addEventListener('error', event => {
  if (event.error || event.message) showStartupError(event.error || event.message);
});
window.addEventListener('unhandledrejection', event => showStartupError(event.reason));

if (!root) {
  document.body.textContent = 'Anycube: Das Element #root fehlt in der HTML-Datei.';
} else {
  import('./kernel-main').catch(showStartupError);
}
