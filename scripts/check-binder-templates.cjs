const assert = require('node:assert/strict');
const { createBrowserCheck, launchBrowser } = require('./lib/browser-check.cjs');

(async () => {
  const live = process.argv.includes('--live');
  const browser = await (live ? launchBrowser() : createBrowserCheck());
  const { call, evaluate, errors } = browser;
  try {
    await call('Page.navigate', { url: live ? 'https://water.gibbhub.io/binder-templates/' :
      'http://127.0.0.1:8782/apps/binder-templates/index.html' });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate('document.readyState==="complete" && !!document.querySelector("#spineTitle text")')) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await evaluate('document.fonts.ready');
    assert.equal(await evaluate('form.checkValidity()'), false);
    await evaluate(`byId('title').value='Filter Maintenance';
      byId('subtitle').value='Monthly Reports';
      byId('department').value='Public Works'; render()`);
    assert.equal(await evaluate('form.checkValidity()'), true);
    assert.equal(await evaluate('byId("coverYear").textContent + byId("spineYear").textContent'), '');
    assert.equal(await evaluate('document.querySelector(".facility strong").textContent'), 'Water Treatment Facility');
    await evaluate('range.click()');
    assert.equal(await evaluate('form.checkValidity()'), false);
    await evaluate("start.value='2025'; end.value='2024'; render()");
    assert.equal(await evaluate('form.checkValidity()'), false);
    await evaluate("end.value='2027'; render()");
    assert.equal(await evaluate('form.checkValidity()'), true);
    assert.equal(await evaluate('byId("coverYear").textContent'), '2025–2027');
    for (const viewport of [1280, 320]) {
      await call('Emulation.setDeviceMetricsOverride', {width: viewport, height: 960, deviceScaleFactor: 1, mobile: false});
      for (const [value, cut] of [['2',1.875],['0.5',.4375],['1',.875],['6',5.875],['pocket',1],['custom',1.125]]) {
        await evaluate(`size.value='${value}';width.value='1.125';render()`);
        assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
        if (process.env.BINDER_PREVIEW && value === '2') {
          const shot = await call('Page.captureScreenshot', {format:'png', captureBeyondViewport:true});
          require('node:fs').writeFileSync('preview/binder-' + viewport + '.png', Buffer.from(shot.data,'base64'));
        }
        await call('Emulation.setEmulatedMedia', {media:'print'});
        const [w,h] = await evaluate('[byId("spine").getBoundingClientRect().width,byId("spine").getBoundingClientRect().height]');
        assert.equal(w, cut * 96);
        assert.equal(await evaluate('byId("dimensions").textContent'), cut + ' × 11 in');
        assert.equal(h, 11 * 96);
        assert.deepEqual(await evaluate(`[...document.querySelectorAll('#cutLines line')].map(line => {
          const box = line.getBoundingClientRect();
          const sheet = line.closest('figure').getBoundingClientRect();
          return [box.x - sheet.x, box.y - sheet.y, box.width, box.height];
        })`), [(816 - w) / 2, (816 + w) / 2].map(x => [x, 0, 0, h]));
        await call('Emulation.setEmulatedMedia', {media:''});
      }
    }
    // Switching back from print media can recreate the document's font faces.
    await evaluate('document.fonts.ready');
    assert.ok(await evaluate('[...document.fonts].some(face => face.family === "Carlito" && face.status === "loaded")'));
    assert.doesNotMatch(await evaluate('document.body.innerText'), /Aptos|Carlito/i);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const colors = ['#00667d', '#81c342', '#fdb414'];
    assert.deepEqual(await evaluate('Array.from(byId("scheme").options, option => option.value)'), colors);
    for (const color of colors) {
      const dated = color !== colors.at(-1);
      await evaluate(`byId('scheme').value='${color}'; byId('scheme').dispatchEvent(new Event('input',{bubbles:true}))`);
      assert.ok(await evaluate('[...document.querySelectorAll(".papers text")].every(node => getComputedStyle(node).fill === "rgb(23, 61, 80)")'));
      if (!dated) await evaluate("range.click(); start.value=''; render()");
      const {data} = await call('Page.printToPDF',{preferCSSPageSize:true});
      const loading = pdfjs.getDocument({fontExtraProperties:true, data:new Uint8Array(Buffer.from(data,'base64'))});
      const pdf = await loading.promise;
      assert.equal(pdf.numPages,2);
      for (const number of [1,2]) {
        const page = await pdf.getPage(number);
        assert.deepEqual(page.view,[0,0,612,792]);
        const ops = await page.getOperatorList();
        const fonts = ops.argsArray.filter((_, i) => ops.fnArray[i] === pdfjs.OPS.setFont)
          .map(([id]) => page.commonObjs.get(id).name);
        assert.ok(fonts.length && fonts.every(name => /Carlito/i.test(name)), JSON.stringify(fonts));
        const strokes = ops.argsArray.filter((_, i) => ops.fnArray[i] === pdfjs.OPS.setStrokeRGBColor);
        assert.ok(strokes.some(args => args[0] === color), JSON.stringify(strokes));
        const fills = ops.argsArray.filter((_, i) => ops.fnArray[i] === pdfjs.OPS.setFillRGBColor);
        assert.ok(fills.some(args => args[0] === '#173d50'), JSON.stringify(fills));
        const text = (await page.getTextContent()).items.map(i=>i.str).join('').replace(/\s/g,'');
        if (number === 1) assert.match(text,/PUBLICWORKS/);
        assert.match(text,/FilterMaintenanceMonthlyReports/);
        if (dated) assert.match(text,/2025.2027/);
        else assert.doesNotMatch(text,/2025|2027|YYYY/);
        assert.doesNotMatch(text,/Binderdetails|Printor/);
      }
      await loading.destroy();
    }
    await evaluate("start.value='2025'; byId('subtitle').value=''; byId('title').value='W'.repeat(100); render()");
    assert.equal(await evaluate('byId("coverSubtitle").textContent + byId("spineSubtitle").textContent'), '');
    assert.equal(await evaluate('byId("spineYear").textContent'),'2025');
    assert.ok(await evaluate('byId("coverTitle").getBBox().width < 530 && byId("spineTitle").getBBox().width < 580'));
    await evaluate("size.value='pocket'; size.dispatchEvent(new Event('input',{bubbles:true}))");
    assert.equal(await evaluate('form.checkValidity()'), false);
    await evaluate("width.value='2.5';render()");
    assert.equal(await evaluate('byId("dimensions").textContent'), '2.375 × 11 in');
    assert.deepEqual(errors, []);
    console.log('Binder preview, form validation, dimensions and two Letter pages passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
