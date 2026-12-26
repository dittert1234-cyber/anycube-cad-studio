import { test, expect } from '@playwright/test';

test('OpenCascade loads, builds solids and exports CAD files', async ({ page }) => {
  await page.goto('/kernel.html');

  await expect(page.locator('.status')).toContainText('OpenCascade bereit', { timeout: 120000 });

  const buildButton = page.getByRole('button', { name: '3D-Modell berechnen' });
  const statusMessage = page.locator('.message p');

  await buildButton.click();
  await expect(statusMessage).toContainText('Quader als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });
  await expect(page.getByRole('button', { name: 'STL', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'STEP', exact: true })).toBeEnabled();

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

  await page.getByLabel('Zentrale Durchgangsbohrung').check();
  await buildButton.click();
  await expect(statusMessage).toContainText('Quader als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });

  await page.locator('select').first().selectOption('none');
  await page.getByRole('button', { name: 'Zylinder', exact: true }).click();
  await buildButton.click();
  await expect(statusMessage).toContainText('Zylinder als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });

  await page.getByRole('button', { name: 'Kugel', exact: true }).click();
  await buildButton.click();
  await expect(statusMessage).toContainText('Kugel als OpenCascade-Volumenkörper berechnet', { timeout: 120000 });

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'STEP', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.step$/i);
});
