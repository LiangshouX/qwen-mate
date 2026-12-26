import { expect, test, type Locator, type Page } from '@playwright/test';

type GeometryTestWindow = Window & typeof globalThis & {
  sendToJava?: (message: string) => void;
  historyLoadComplete?: (expectedMessageCount?: number) => void;
  updateSlashCommands?: (json: string) => void;
};

const FONT_SIZE_LEVELS = [1, 2, 3, 4, 5, 6];
const NARROW_SHORT_VIEWPORT = { width: 260, height: 420 };

async function expectInsideViewport(page: Page, locator: Locator, label: string) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  expect(box, `${label} should have a visible bounding box`).not.toBeNull();
  expect(viewport, 'viewport should be available').not.toBeNull();
  if (!box || !viewport) return;

  const tolerance = 1;
  expect(box.x, `${label} left edge`).toBeGreaterThanOrEqual(-tolerance);
  expect(box.y, `${label} top edge`).toBeGreaterThanOrEqual(-tolerance);
  expect(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(viewport.width + tolerance);
  expect(box.y + box.height, `${label} bottom edge`).toBeLessThanOrEqual(viewport.height + tolerance);
}

async function expectShellGeometry(page: Page, label: string) {
  const metrics = await page.evaluate(() => {
    const app = document.getElementById('app');
    if (!app) return null;
    const rect = app.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      zoom: app.style.zoom,
    };
  });
  expect(metrics, `${label}: #app should exist`).not.toBeNull();
  if (!metrics) return;

  expect(Math.abs(metrics.width - metrics.innerWidth), `${label}: #app width`).toBeLessThanOrEqual(1);
  expect(Math.abs(metrics.height - metrics.innerHeight), `${label}: #app height`).toBeLessThanOrEqual(1);
  expect(metrics.zoom, `${label}: #app zoom`).toBe('');

  const inputBox = page.locator('.chat-input-box').first();
  const sendButton = page.locator('.submit-button').first();
  await expect(inputBox, `${label}: input box`).toBeVisible();
  await expect(sendButton, `${label}: send button`).toBeVisible();
  await expectInsideViewport(page, inputBox, `${label}: input box`);
  await expectInsideViewport(page, sendButton, `${label}: send button`);
}

async function runGeometryFlow(page: Page, label: string) {
  await expectShellGeometry(page, `${label} initial`);

  // Open and close a selector dropdown, then verify geometry.
  const selectorButton = page.locator('.button-area-left .selector-button').first();
  await selectorButton.click();
  const selectorDropdown = page.locator('.selector-dropdown').first();
  await expect(selectorDropdown).toBeVisible();
  await expectInsideViewport(page, selectorDropdown, `${label}: selector dropdown`);
  await page.mouse.click(2, 2);
  await expect(page.locator('.selector-dropdown')).toHaveCount(0);
  await expectShellGeometry(page, `${label} after closing selector dropdown`);

  // Trigger the history-load-complete DOM commit/repaint path.
  await page.evaluate(() => {
    (window as GeometryTestWindow).historyLoadComplete?.(0);
  });
  await page.waitForTimeout(80);
  await expectShellGeometry(page, `${label} after history load complete repaint`);

  // Open the slash-command completion dropdown and verify it stays in viewport.
  await page.evaluate(() => {
    (window as GeometryTestWindow).updateSlashCommands?.(JSON.stringify([
      { name: '/help', description: 'Show help for Qwen Code' },
      { name: '/model', description: 'Switch the active model' },
    ]));
  });
  const editable = page.locator('.input-editable');
  await editable.click();
  await page.keyboard.type('/');
  const completionDropdown = page.locator('.completion-dropdown');
  await expect(completionDropdown).toBeVisible();
  await expectInsideViewport(page, completionDropdown, `${label}: completion dropdown`);
  await expectShellGeometry(page, `${label} with completion dropdown open`);

  await editable.fill('');
  await page.mouse.click(2, 2);
  await expect(page.locator('.completion-dropdown')).toHaveCount(0);
}

test.beforeEach(async ({ page }, testInfo) => {
  const level = Number(/level (\d+)/.exec(testInfo.title)?.[1] ?? '3');
  await page.addInitScript(({ fontSizeLevel }) => {
    localStorage.setItem('fontSizeLevel', String(fontSizeLevel));
    localStorage.setItem('model-selection-state', JSON.stringify({
      provider: 'qwen',
      qwenModel: 'qwen3-max',
      qwenPermissionMode: 'bypassPermissions',
    }));

    const bridge = window as GeometryTestWindow & { __sentMessages?: string[] };
    bridge.__sentMessages = [];
    bridge.sendToJava = (message) => {
      bridge.__sentMessages?.push(message);
      if (message.startsWith('get_dependency_status:')) {
        setTimeout(() => {
          const callback = (window as unknown as Record<string, unknown>).updateDependencyStatus;
          if (typeof callback === 'function') {
            callback(JSON.stringify({
              'qwen-sdk': { status: 'installed', meetsMinimumVersion: true },
            }));
          }
        }, 0);
      }
    };
  }, { fontSizeLevel: level });

  await page.goto('/');
  await expect(page.locator('.input-editable')).toBeVisible();
  await page.addStyleTag({ content: '#__vconsole { display: none !important; }' });
});

for (const level of FONT_SIZE_LEVELS) {
  test(`font scale level ${level} preserves shell geometry across repaint flows`, async ({ page }) => {
    await expect
      .poll(async () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-scale').trim()))
      .not.toBe('');

    await runGeometryFlow(page, `level ${level} default viewport`);

    await page.setViewportSize(NARROW_SHORT_VIEWPORT);
    await page.waitForTimeout(100);
    await runGeometryFlow(page, `level ${level} 260x420`);
  });
}
