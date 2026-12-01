const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ZipFile } = require('yazl');

const tanks = ['HZ', 'NLZ', 'WLZ', 'ELZ'];
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function entries(dir) {
  try { return await fs.readdir(dir, { withFileTypes: true }); }
  catch (err) { if (err.code === 'ENOENT') return []; throw err; }
}

function photoExtensions(bytes) {
  const header = bytes.toString('latin1', 0, 12);
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return ['jpg', 'jpeg'];
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return ['png'];
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) return ['webp'];
  if (header.slice(4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(header.slice(8))) return ['heic', 'heif'];
  return [];
}

module.exports = function register(app, root = path.join(__dirname, 'data', 'tank-inspections')) {
  const api = express.Router();
  const route = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.param('date', (req, res, next, date) => {
    const parsed = new Date(date + 'T12:00:00Z');
    if (!datePattern.test(date) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) {
      return res.status(400).json({ error: 'Choose a valid inspection date.' });
    }
    next();
  });

  async function list(date) {
    const result = {};
    for (const tank of tanks) {
      result[tank] = (await entries(path.join(root, date, tank)))
        .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
        .map(entry => entry.name).sort();
    }
    return result;
  }

  api.get('/', route(async (req, res) => {
    const dates = (await entries(root)).filter(entry => entry.isDirectory() && datePattern.test(entry.name));
    const populated = [];
    for (const { name } of dates) {
      for (const tank of tanks) {
        if ((await entries(path.join(root, name, tank))).some(entry => entry.isFile() && !entry.name.startsWith('.'))) {
          populated.push(name);
          break;
        }
      }
    }
    res.json(populated.sort().reverse());
  }));
  api.get('/:date', route(async (req, res) => res.json(await list(req.params.date))));
  api.delete('/:date/:tank', express.json({ limit: '1mb' }), route(async (req, res) => {
    const { date, tank } = req.params;
    const names = req.body?.names;
    if (!tanks.includes(tank) || !Array.isArray(names) || !names.length ||
        names.some(name => typeof name !== 'string' || !name || name.startsWith('.') || /[/\\:\x00]/.test(name))) {
      return res.status(400).json({ error: 'Choose photos from one tank.' });
    }
    const dir = path.join(root, date, tank);
    const existing = new Set((await entries(dir)).filter(entry => entry.isFile()).map(entry => entry.name));
    let deleted = 0;
    for (const name of new Set(names)) {
      if (!existing.has(name)) continue;
      try { await fs.unlink(path.join(dir, name)); deleted++; }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
    }
    res.json({ deleted });
  }));
  api.post('/:date/:tank', express.raw({ type: 'application/octet-stream', limit: '32mb', inflate: false }), route(async (req, res) => {
    const { date, tank } = req.params;
    const name = req.query.name;
    if (!tanks.includes(tank) || typeof name !== 'string' || !name || Buffer.byteLength(name) > 180 ||
        /[<>:"/\\|?*\x00-\x1f]|^[. ]|[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) {
      return res.status(400).json({ error: 'Check the tank and use a Windows-compatible photo filename.' });
    }
    const ext = path.extname(name);
    if (!Buffer.isBuffer(req.body) || !photoExtensions(req.body).includes(ext.slice(1).toLowerCase())) {
      return res.status(415).json({ error: 'Select a JPEG, PNG, WebP, HEIC or HEIF photo.' });
    }
    const dir = path.join(root, date, tank);
    await fs.mkdir(dir, { recursive: true });
    const temp = path.join(dir, '.' + randomUUID());
    try {
      await fs.writeFile(temp, req.body, { flag: 'wx' });
      for (let n = 1; ; n++) {
        const filename = n === 1 ? name : path.basename(name, ext) + ' (' + n + ')' + ext;
        try { await fs.link(temp, path.join(dir, filename)); }
        catch (err) { if (err.code === 'EEXIST') continue; throw err; }
        return res.status(201).json({ filename });
      }
    } finally { await fs.rm(temp, { force: true }); }
  }));
  api.get('/:date/download', route(async (req, res) => {
    const { date } = req.params;
    const files = await list(date);
    if (!Object.values(files).some(group => group.length)) return res.status(404).json({ error: 'No photos for this date.' });
    const [year, month, day] = date.split('-');
    const folder = month + '.' + day + '.' + year + ' Tank Inspection Pictures';
    const zip = new ZipFile();
    zip.on('error', err => res.destroy(err));
    res.attachment(folder + '.zip');
    zip.outputStream.pipe(res);
    for (const tank of tanks) {
      const prefix = folder + '/' + tank + '/';
      zip.addEmptyDirectory(prefix);
      const used = new Set();
      for (const name of files[tank]) {
        const ext = path.extname(name);
        let exportName = name;
        for (let n = 2; used.has(exportName.toLowerCase()); n++) {
          exportName = path.basename(name, ext) + ' (' + n + ')' + ext;
        }
        used.add(exportName.toLowerCase());
        zip.addFile(path.join(root, date, tank, name), prefix + exportName, { compress: false });
      }
    }
    zip.end();
  }));
  api.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: err.status === 413 ? 'Each photo must be 32 MB or smaller.' : 'The server could not complete the request.' });
  });
  app.use('/api/tank-inspections', api);
};
