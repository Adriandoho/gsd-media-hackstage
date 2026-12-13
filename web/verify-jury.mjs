import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(new URL('../desktop/package.json', import.meta.url))('playwright-core');
const root = join(import.meta.dirname, 'dist/jury');
const headers = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8')).headers[0].headers;
const live = process.argv.includes('--live');
const base = live ? 'https://gsd-media-hackstage.vercel.app' : 'https://gsd.test';
const output = process.env.GSD_TEST_CAPTURE;
if (output) await mkdir(output, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [width, height] of [[1280, 720], [1440, 900], [390, 844], [320, 640]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    const errors = [];
    page.setDefaultTimeout(live ? 15000 : 4500);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 140)); });
    page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== base || !/^\/(?:assets\/[\w.-]+|promo\.mp4)?$/.test(url.pathname) || route.request().method() !== 'GET') {
        errors.push('Unexpected request ' + url.pathname);
        return route.abort();
      }
      if (live) return route.continue();
      return route.fulfill({
        path: join(root, url.pathname === '/' ? 'index.html' : url.pathname),
        headers: Object.fromEntries(headers.map(({ key, value }) => [key, value])),
      });
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const link = name => page.getByRole('link', { name, exact: true });
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(280);
      const issues = await page.evaluate(() => [...document.querySelectorAll('main,main a,main button,main input,main section,main article,main img,main header')]
        .filter(el => el.clientWidth && !el.closest('[hidden],dialog:not([open])'))
        .filter(el => el.getBoundingClientRect().right > innerWidth + 2 || el.getBoundingClientRect().left < -2)
        .map(el => el.getAttribute('aria-label') || el.className));
      if (output) await page.screenshot({ path: join(output, width + '-' + name + '.png') });
      assert.deepEqual(issues, [], width + ' ' + name + ' overflow ' + issues);
      assert.deepEqual(errors, []);
    };
    const response = await page.goto(base);
    assert.equal(response.status(), 200);
    for (const { key, value } of headers) assert.equal(await response.headerValue(key), value, key);
    await link('Încearcă demo-ul').waitFor();
    await page.getByText('Clac · 3D creat cu AI').waitFor();
    assert.equal(await button('Vezi filmul').count(), process.argv.includes('--promo') ? 1 : 0);
    if (width === 390) assert.ok(!(await page.locator('.clac img').getAttribute('src')).includes('motion'));
    await capture('home');
    if (process.argv.includes('--promo')) {
      await button('Vezi filmul').click();
      await page.waitForFunction(() => document.querySelector('dialog[open] video')?.currentTime > 0);
      await button('Închide filmul').click();
      await page.waitForFunction(() => document.querySelector('dialog video')?.paused);
    }
    await link('Încearcă demo-ul').click();
    await page.locator('.frames button').first().waitFor();
    await page.getByText(/Demo fictiv · Generat cu AI/).waitFor();
    assert.ok(await button('Montează').isDisabled());
    await link('Editing Room').click();
    await link('Alege un cadru în AI Studio').click();
    await page.locator('.frames button').first().click();
    await page.locator('.frames button').nth(1).click();
    assert.equal(await page.locator('.frames [aria-pressed=true]').count(), 1);
    await capture('studio');
    await link('Montează').click();
    await button('Redă').waitFor();
    await page.reload();
    await link('Cadru 02').waitFor();
    await capture('editor');
    await button('Redă').click();
    await page.waitForFunction(() => Number(document.querySelector('input[type=range]').value) > .25);
    await button('Pauză').click();
    await page.getByRole('slider').press('End');
    await button('Compară').click();
    assert.equal(await page.locator('figure').count(), 2);
    await capture('compare');
    await button('v1').click();
    await button('Aprobă v1').click();
    await button('v2').click();
    await button('Aprobă v2').click();
    await button('Simulează exportul').click();
    await link('Vezi rețeaua').click();
    await button('Topologie').waitFor();
    assert.equal(await page.locator('.network-tests li').count(), 10);
    await capture('network');
    await button('Permise').click();
    assert.equal(await page.locator('.network-tests li').count(), 6);
    await button('Blocate').click();
    assert.equal(await page.locator('.network-tests li').count(), 4);
    await page.locator('.zone-keys button').last().click();
    assert.match(await page.locator('#zone-description').textContent(), /bastion/);
    await button('Topologie').click();
    await page.waitForFunction(() => document.querySelector('dialog[open] img')?.naturalWidth > 0);
    await page.keyboard.press('Escape');
    await page.reload();
    await page.locator('main a[href="#/acasa"]').click();
    if (width < 860) await button('Proiecte').click();
    await page.locator('aside a[href="#/conexiuni"]').click();
    await page.getByRole('heading', { name: 'GSD MCP' }).waitFor();
    await page.goto(base + '/#/acasa');
    await page.getByRole('textbox', { name: 'Mesaj în Brief' }).fill('Exemplu sintetic');
    await button('Trimite în Brief').click();
    await page.waitForURL('**/#/studio');
    await link('Editing Room').click();
    await page.waitForURL('**/#/editing');
    await page.waitForTimeout(250);
    assert.deepEqual(errors, []);
    console.log(width, 'passed · home, demo, selection, editing, export, network, reload, connections, brief');
    await page.close();
  }
} finally {
  await browser.close();
}
