import { test, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

// The CAD UI is protected by AuthGate. Give browser tests a deterministic
// authenticated session and mock only the Supabase user lookup.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('anycube.auth.session.v1', JSON.stringify({
      access_token: 'playwright-test-token',
      refresh_token: 'playwright-test-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { email: 'playwright@example.test' },
    }));
  });
  await page.route('https://wuvwqbkwwnzqoejkrlhl.supabase.co/auth/v1/user', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'playwright-user', email: 'playwright@example.test' }),
    }),
  );
});

test('OpenCascade loads, builds solids, creates positioned holes and exports CAD files', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });

  const buildButton = page.getByRole('button', { name: '3D-Modell berechnen' });
  const statusMessage = page.locator('.message p');
  await buildButton.click();
  await expect(statusMessage).toContainText('Quader als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'STEP', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '3MF', exact: true })).toBeEnabled();

  await page.getByLabel('Breite X (mm)').fill('55');
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeDisabled();
  await buildButton.click();
  await expect(statusMessage).toContainText('Quader als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });

  await page.locator('select').first().selectOption('fillet');
  await buildButton.click();
  await expect(statusMessage).toContainText('Quader als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await page.locator('select').first().selectOption('chamfer');
  await buildButton.click();
  await expect(statusMessage).toContainText('Quader als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });

  const draftInputs = page.locator('.hole-draft input');
  await draftInputs.nth(0).fill('-12');
  await draftInputs.nth(1).fill('0');
  await draftInputs.nth(2).fill('6');
  await page.getByRole('button', { name: '+ Bohrung hinzufügen' }).click();
  await draftInputs.nth(0).fill('12');
  await page.getByRole('button', { name: '+ Bohrung hinzufügen' }).click();
  await expect(page.locator('.hole-item')).toHaveCount(2);
  await buildButton.click();
  await expect(statusMessage).toContainText('2 Bohrungen berücksichtigt', { timeout: 120000 });

  await page.locator('.hole-item').nth(1).locator('input').nth(0).fill('-12');
  await buildButton.click();
  await expect(statusMessage).toContainText('überschneidet sich mit Bohrung 1', { timeout: 120000 });
  await page.locator('.hole-item').nth(1).locator('input').nth(0).fill('12');
  await buildButton.click();
  await expect(statusMessage).toContainText('2 Bohrungen berücksichtigt', { timeout: 120000 });

  await page.locator('.hole-item').first().locator('input').nth(3).fill('8');
  await buildButton.click();
  await expect(statusMessage).toContainText('davon 1 Sackloch', { timeout: 120000 });
  await page.getByRole('button', { name: 'Bohrung 1 entfernen' }).click();
  await page.getByRole('button', { name: 'Bohrung 1 entfernen' }).click();
  await page.locator('select').first().selectOption('none');
  await page.getByRole('button', { name: 'Zylinder', exact: true }).click();
  await expect(page.locator('.empty-overlay')).toBeVisible();
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '3MF', exact: true })).toBeDisabled();
  await expect(page.locator('.viewport-head')).toContainText('Zylinder');
  await buildButton.click();
  await expect(statusMessage).toContainText('Zylinder als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await page.getByRole('button', { name: 'Zylinder', exact: true }).click();
  await page.getByLabel('Gewindegröße').selectOption('M6');
  await page.getByRole('button', { name: '+ Außengewinde anwenden' }).click();
  await expect(page.locator('.panel > label.field-label').filter({ hasText: 'Durchmesser (mm)' }).locator('input')).toHaveValue('6');
  await buildButton.click();
  await expect(statusMessage).toContainText('metrisches Außengewinde M6 als Helix erzeugt', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Gewinde entfernen' }).click();

  await page.getByRole('button', { name: 'Quader', exact: true }).click();
  await page.getByLabel('Gewindeart').selectOption('internal');
  await page.getByLabel('Gewindegröße').selectOption('M6');
  await page.getByLabel('Gewindetiefe (mm)').fill('4');
  await page.getByRole('button', { name: '+ Innengewinde anwenden' }).click();
  await buildButton.click();
  await expect(statusMessage).toContainText('metrisches Innengewinde M6 als Helix erzeugt', { timeout: 120000 });
  await page.getByRole('button', { name: 'Gewinde entfernen' }).click();

  await page.getByRole('button', { name: 'Kugel', exact: true }).click();
  await buildButton.click();
  await expect(statusMessage).toContainText('Kugel als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '3MF', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.3mf$/i);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const archive = unzipSync(Buffer.concat(chunks));
  expect(archive['[Content_Types].xml']).toBeTruthy();
  expect(archive['_rels/.rels']).toBeTruthy();
  expect(archive['3D/3dmodel.model']).toBeTruthy();
  const modelXml = strFromU8(archive['3D/3dmodel.model']);
  expect(modelXml).toContain('unit="millimeter"');
  expect(modelXml).toContain('<vertices>');
  expect(modelXml).toContain('<triangles>');
  expect(modelXml).toMatch(/<triangle v1="/);
});

test('Hollow box wall thickness produces a valid printable model and 3MF', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  await page.getByLabel('Breite X (mm)').fill('40');
  await page.getByLabel('Tiefe Y (mm)').fill('30');
  await page.getByLabel('Hohlkörper aktivieren').check();
  await page.getByLabel('Wandstärke (mm)', { exact: true }).fill('2');
  await page.getByLabel('Boden- / Deckelstärke (mm)').fill('3');
  await page.getByLabel('Öffnung').selectOption('open');
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Hohlkörper mit 2 mm Wandstärke und 3 mm Bodenstärke (oben offen)', { timeout: 120000 });
  await expect(page.getByRole('button', { name: '3MF', exact: true })).toBeEnabled();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '3MF', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.3mf$/i);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const archive = unzipSync(Buffer.concat(chunks));
  const modelXml = strFromU8(archive['3D/3dmodel.model']);
  expect(modelXml).toContain('<vertices>');
  expect(modelXml).toContain('<triangles>');
  await page.getByLabel('Öffnung').selectOption('closed');
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Hohlkörper mit 2 mm Wandstärke und 3 mm Bodenstärke (geschlossen)', { timeout: 120000 });
});

test('2D sketch profile extrudes into a solid and accepts a positioned hole', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  await page.getByRole('button', { name: 'Skizze', exact: true }).click();
  await page.getByLabel('Extrusionshöhe (mm)').fill('35');
  const canvas = page.locator('.sketch-canvas');
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Skizzenfläche ist nicht sichtbar.');
  await canvas.click({ position: { x: bounds.width * 100 / 320, y: bounds.height * 205 / 320 } });
  await canvas.click({ position: { x: bounds.width * 220 / 320, y: bounds.height * 205 / 320 } });
  await canvas.click({ position: { x: bounds.width * 160 / 320, y: bounds.height * 100 / 320 } });
  await expect(page.locator('.small-note').filter({ hasText: '3 Punkte' })).toContainText('Profil kann extrudiert werden.');
  const holeInputs = page.locator('.hole-draft input');
  await holeInputs.nth(0).fill('0');
  await holeInputs.nth(1).fill('0');
  await holeInputs.nth(2).fill('4');
  await page.getByRole('button', { name: '+ Bohrung hinzufügen' }).click();
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Skizzen-Extrusion als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await expect(page.locator('.message p')).toContainText('1 Bohrung berücksichtigt');
  await expect(page.getByRole('button', { name: '3MF', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Skizze leeren' }).click();
  const bowTie = [[100, 205], [220, 115], [100, 115], [220, 205]];
  for (const [x, y] of bowTie) {
    await canvas.click({ position: { x: bounds.width * x / 320, y: bounds.height * y / 320 } });
  }
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Die Skizze schneidet sich selbst', { timeout: 120000 });
});

test('ChatGPT CAD JSON can be imported as a real parametric cylinder', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  await page.getByLabel('ChatGPT-CAD-JSON').fill(JSON.stringify({
    kind: 'cylinder', width: 40, depth: 30, height: 45, diameter: 24,
    edgeTreatment: 'none', edgeAmount: 2, holes: [], thread: null, hollow: null
  }));
  await page.getByRole('button', { name: 'CAD-Auftrag übernehmen' }).click();
  await expect(page.locator('.viewport-head')).toContainText('Zylinder');
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Zylinder als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
});


test('2D sketch profiles accept exact editable XY coordinates', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  await page.getByRole('button', { name: 'Skizze', exact: true }).click();
  const canvas = page.locator('.sketch-canvas');
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Skizzenfläche ist nicht sichtbar.');
  await canvas.click({ position: { x: bounds.width * 100 / 320, y: bounds.height * 205 / 320 } });
  await canvas.click({ position: { x: bounds.width * 220 / 320, y: bounds.height * 205 / 320 } });
  await canvas.click({ position: { x: bounds.width * 160 / 320, y: bounds.height * 100 / 320 } });
  await page.getByLabel('Punkt 1 X (mm)').fill('-18');
  await page.getByLabel('Punkt 1 Y (mm)').fill('-12');
  await page.getByLabel('Punkt 2 X (mm)').fill('18');
  await page.getByLabel('Punkt 2 Y (mm)').fill('-12');
  await page.getByLabel('Punkt 3 X (mm)').fill('0');
  await page.getByLabel('Punkt 3 Y (mm)').fill('18');
  await expect(page.getByLabel('Punkt 1 X (mm)')).toHaveValue('-18');
  await expect(page.getByLabel('Punkt 3 Y (mm)')).toHaveValue('18');
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Skizzen-Extrusion als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '3MF', exact: true })).toBeEnabled();
});


test('extruded sketch profiles support real fillets and chamfers', async ({ page }) => {
  test.setTimeout(240000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  await page.getByRole('button', { name: 'Skizze', exact: true }).click();
  const canvas = page.locator('.sketch-canvas');
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Skizzenfläche ist nicht sichtbar.');
  for (const [x, y] of [[100, 100], [220, 100], [220, 220], [100, 220]]) {
    await canvas.click({ position: { x: bounds.width * x / 320, y: bounds.height * y / 320 } });
  }
  await page.getByLabel('Bearbeitung').selectOption('fillet');
  await page.getByLabel('Radius / Fasenmaß (mm)').fill('1');
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Skizzen-Extrusion als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeEnabled();

  await page.getByLabel('Bearbeitung').selectOption('chamfer');
  await page.getByRole('button', { name: '3D-Modell berechnen' }).click();
  await expect(page.locator('.message p')).toContainText('Skizzen-Extrusion als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STEP', exact: true })).toBeEnabled();
});


test('boolean second body supports union, subtraction and intersection', async ({ page }) => {
  test.setTimeout(300000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  await page.getByLabel('Breite X (mm)').fill('40');
  await page.getByLabel('Tiefe Y (mm)').fill('30');
  await page.getByLabel('Höhe Z (mm)').fill('20');
  await page.getByLabel('Zweiten Körper verwenden').check();
  await page.getByLabel('Zweiter Körper Durchmesser').fill('12');
  await page.getByLabel('Zweiter Körper Höhe Z').fill('25');
  await page.getByLabel('Zweiter Körper Position X').fill('20');
  await page.getByLabel('Zweiter Körper Position Y').fill('15');
  await page.getByLabel('Zweiter Körper Position Z').fill('-2');

  const build = page.getByRole('button', { name: '3D-Modell berechnen' });
  const status = page.locator('.message p');
  await page.getByLabel('Boolesche Operation').selectOption('subtract');
  await build.click();
  await expect(status).toContainText('boolesche Differenz mit zweitem Zylinder berechnet', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STEP', exact: true })).toBeEnabled();

  await page.getByLabel('Boolesche Operation').selectOption('union');
  await build.click();
  await expect(status).toContainText('boolesche Vereinigung mit zweitem Zylinder berechnet', { timeout: 120000 });

  await page.getByLabel('Boolesche Operation').selectOption('intersect');
  await build.click();
  await expect(status).toContainText('boolesche Schnittmenge mit zweitem Zylinder berechnet', { timeout: 120000 });
});


test('AI figure JSON builds a positioned multi-part assembly and exports 3MF', async ({ page }) => {
  test.setTimeout(240000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  const figure = {
    schema: 'anycube.figure',
    version: 1,
    name: 'Testfigur',
    units: 'mm',
    targetHeight: 80,
    parts: [
      { id: 'body', name: 'Körper', kind: 'cylinder', dimensions: { diameter: 24, height: 40 }, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, parentId: null, assembly: 'union' },
      { id: 'head', name: 'Kopf', kind: 'sphere', dimensions: { diameter: 20 }, position: { x: 0, y: 0, z: 28 }, rotation: { x: 0, y: 0, z: 0 }, parentId: 'body', assembly: 'union' },
      { id: 'hat', name: 'Hut', kind: 'cylinder', dimensions: { diameter: 26, height: 5 }, position: { x: 0, y: 0, z: 42 }, rotation: { x: 0, y: 0, z: 0 }, parentId: 'head', assembly: 'separate' }
    ]
  };
  await page.getByLabel('Figuren-CAD-JSON').fill(JSON.stringify(figure));
  await page.getByRole('button', { name: 'Figur als 3D-Modell erstellen' }).click();
  await expect(page.locator('.message p')).toContainText('Figur "Testfigur" mit 3 Einzelteilen', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'STEP', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '3MF', exact: true })).toBeEnabled();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '3MF', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.3mf$/i);
});


test('AI figure JSON rejects unknown fields and invalid parent references', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto('/kernel.html');
  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });
  const basePart = {
    id: 'body', name: 'Körper', kind: 'box',
    dimensions: { width: 20, depth: 20, height: 30 },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    parentId: null, assembly: 'union'
  };
  const doc = { schema: 'anycube.figure', version: 1, name: 'Ungültige Figur', units: 'mm', targetHeight: 30, parts: [basePart], surprise: true };
  await page.getByLabel('Figuren-CAD-JSON').fill(JSON.stringify(doc));
  await page.getByRole('button', { name: 'Figur als 3D-Modell erstellen' }).click();
  await expect(page.locator('.message p')).toContainText('unbekannte Eigenschaften');
  delete doc.surprise;
  doc.parts[0].parentId = 'missing-part';
  await page.getByLabel('Figuren-CAD-JSON').fill(JSON.stringify(doc));
  await page.getByRole('button', { name: 'Figur als 3D-Modell erstellen' }).click();
  await expect(page.locator('.message p')).toContainText('verweist auf kein gültiges Teil');
});
