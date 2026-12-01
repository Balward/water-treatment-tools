const assert = require('node:assert/strict');
const { createBrowserCheck } = require('./lib/browser-check.cjs');

(async () => {
  const browser = await createBrowserCheck();
  try {
    await browser.call('Network.enable');
    await browser.call('Network.setBlockedURLs', { urls: ['https://*'] });
    for (const width of [1440, 360]) {
      await browser.call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      let reference;
      for (const route of ['/', '/apps/tank-inspections/index.html', '/apps/mwat-calculator/index.html', '/apps/nh4-loading/index.html']) {
        await browser.call('Page.navigate', { url: 'http://127.0.0.1:8782' + route });
        for (let i = 0; i < 100; i++) {
          if (await browser.evaluate('!!document.querySelector("#opsAppMenu") && document.readyState === "complete"')) break;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        await browser.evaluate('document.fonts.ready');
        const layout = await browser.evaluate(`(() => {
          const header = document.querySelector('.site-header');
          return [header, header.querySelector('.brand img'), header.querySelector('.facility'), header.querySelector('[data-ops-menu]')].map(el => {
            const r = el.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height].map(Math.round);
          });
        })()`);
        if (!reference) reference = layout;
        assert.deepEqual(layout, reference, route + ' banner matches Operations Home at ' + width);
        await browser.evaluate('document.querySelector("[data-ops-menu]").click()');
        assert.equal(await browser.evaluate('document.querySelector("#opsAppMenu").open'), true);
        assert.equal(await browser.evaluate('document.querySelector("#opsAppMenu [aria-current]").dataset.opsDestination'), await browser.evaluate('document.body.dataset.opsApp'));
        await browser.evaluate('document.querySelector(".ops-app-menu-close").click()');
      }
    }
    console.log('Shared banners and app menus match Operations Home at desktop and mobile widths.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
