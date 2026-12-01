const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const express = require('express');
const { launchBrowser } = require('./lib/browser-check.cjs');
const register = require('../tank-inspections-api');

async function until(browser, condition) {
  for (let i = 0; i < 100; i++) {
    if (await browser.evaluate(condition)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('Timed out waiting for ' + condition);
}

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tank-inspection-check-'));
  const app = express();
  register(app, temp);
  app.use('/tank-inspections', express.static('apps/tank-inspections'));
  for (const dir of ['apps/tank-inspections', 'shared', 'assets']) app.use('/' + dir, express.static(dir));
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const browsers = [];
  try {
    const first = await launchBrowser();
    browsers.push(first);
    await first.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
    await first.call('Page.navigate', { url: base + '/tank-inspections/' });
    await until(first, 'document.querySelector("summary")?.textContent === "0 saved photos"');
    await first.evaluate(`date.value='2026-11-30'; date.onchange();`);
    await until(first, 'document.querySelector("summary").textContent === "0 saved photos"');
    const photo = await fs.readFile('assets/logos/favicon.png');
    await first.evaluate(`(() => {
      const data = new DataTransfer();
      const bytes = Uint8Array.from(atob('${photo.toString('base64')}'), ch => ch.charCodeAt(0));
      data.items.add(new File([bytes], 'inspection.png'));
      data.items.add(new File([bytes], 'inspection.png'));
      const picker = document.querySelector('input[type=file]');
      picker.files = data.files;
      picker.dispatchEvent(new Event('change'));
      if (!document.querySelector('#uploadDialog:modal') || progress.hidden || !done.hidden ||
          !detail.textContent.includes('Photo 1 of 2') || dialog.getBoundingClientRect().right > innerWidth) {
        throw Error('Upload progress was not visible within the mobile viewport');
      }
    })()`);
    await until(first, 'document.querySelector("summary").textContent === "2 saved photos"');
    assert.equal(await first.evaluate('title.textContent'), 'Upload complete');
    await first.evaluate('done.click()');
    assert.equal(await first.evaluate('dialog.open'), false);
    const other = await launchBrowser();
    browsers.push(other);
    await other.call('Page.navigate', { url: base + '/tank-inspections/' });
    await until(other, 'document.querySelector("#saved")?.options.length === 2');
    await other.evaluate("saved.value = '2026-11-30'; saved.onchange()");
    await until(other, 'document.querySelector("#download")?.disabled === false');
    const reply = await fetch(base + '/api/tank-inspections/2026-11-30/download');
    const folder = '11.30.2026 Tank Inspection Pictures';
    assert.ok(reply.headers.get('content-disposition').includes(folder + '.zip'));
    const zip = path.join(temp, 'check.zip');
    await fs.writeFile(zip, Buffer.from(await reply.arrayBuffer()));
    const entries = execFileSync('tar', ['-tf', zip], { encoding: 'utf8' }).trim().split(/\r?\n/);
    for (const tank of ['HZ', 'NLZ', 'WLZ', 'ELZ']) assert.ok(entries.includes(folder + '/' + tank + '/'));
    for (const name of ['inspection.png', 'inspection (2).png']) {
      assert.deepEqual(execFileSync('tar', ['-xOf', zip, folder + '/HZ/' + name]), photo);
    }
    assert.equal((await fetch(base + '/api/tank-inspections/2026-11-31')).status, 400);
    const day = base + '/api/tank-inspections/2026-11-30';
    const upload = { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: photo };
    assert.equal((await fetch(day + '/NLZ?name=inspection.png', upload)).status, 201);
    const otherDate = base + '/api/tank-inspections/2026-11-29';
    assert.equal((await fetch(otherDate + '/HZ?name=inspection.png', upload)).status, 201);
    const invalid = await fetch(day + '/HZ', { method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names: ['inspection.png', '../NLZ/inspection.png'] }) });
    assert.equal(invalid.status, 400);
    await other.evaluate(`document.querySelector('details').open = true;
      document.querySelector('.all').click(); window.confirm = () => false;
      document.querySelector('.remove').click()`);
    assert.equal((await (await fetch(day)).json()).HZ.length, 2);
    await other.evaluate(`window.confirm = msg => msg.includes('2 photos') && msg.includes('High Zone Tank') && msg.includes('2026-11-30');
      document.querySelector('.remove').click()`);
    await until(other, 'document.querySelector("summary").textContent === "0 saved photos"');
    assert.deepEqual((await (await fetch(day)).json()).NLZ, ['inspection.png']);
    assert.deepEqual((await (await fetch(otherDate)).json()).HZ, ['inspection.png']);
    const remaining = await fetch(day + '/download');
    await fs.writeFile(zip, Buffer.from(await remaining.arrayBuffer()));
    const updated = execFileSync('tar', ['-tf', zip], { encoding: 'utf8' });
    assert.ok(!updated.includes('/HZ/inspection') && updated.includes('/NLZ/inspection.png'));
    await other.evaluate(`cards.NLZ.querySelector('details').open = true;
      cards.NLZ.querySelector('li input').click(); window.confirm = () => true; cards.NLZ.querySelector('.remove').click()`);
    await until(other, 'document.querySelector("#download").disabled && !Array.from(saved.options).some(option => option.value === "2026-11-30")');
    console.log('Verified uploads, downloads, cancellation, scoped bulk deletion, and removal of empty inspection dates.');
  } finally {
    for (const browser of browsers) await browser.close();
    server.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
