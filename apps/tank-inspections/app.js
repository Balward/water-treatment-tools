'use strict';
const tanks = { HZ: 'High Zone Tank', NLZ: 'North Low Zone Tank', WLZ: 'West Low Zone Tank', ELZ: 'East Low Zone Tank' };
const date = document.querySelector('#date');
const saved = document.querySelector('#saved');
const download = document.querySelector('#download');
const statusLine = document.querySelector('#status');
const dialog = document.querySelector('#uploadDialog');
const title = dialog.querySelector('h2');
const detail = dialog.querySelector('#uploadDetail');
const progress = dialog.querySelector('progress');
const done = dialog.querySelector('button');
dialog.addEventListener('cancel', event => { if (done.hidden) event.preventDefault(); });
const api = '/api/tank-inspections';
const cards = {};
let busy = false;
let revision = 0;

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || 'The server could not complete the request.');
  }
  return response.json();
}

for (const [tank, name] of Object.entries(tanks)) {
  const card = document.createElement('article');
  card.innerHTML = '<h2></h2><button type="button">Add photos</button><input hidden type="file" accept=".jpeg,.jpg,.png,.webp,.heic,.heif" multiple><details><summary></summary><fieldset hidden><label><input type="checkbox" class="all"> Select all</label><ul></ul><button class="remove" disabled>Delete selected</button></fieldset></details>';
  card.querySelector('h2').textContent = name;
  const picker = card.querySelector('input');
  const button = card.querySelector('button');
  button.setAttribute('aria-label', 'Add photos to ' + name);
  button.onclick = () => picker.click();
  picker.onchange = () => upload(tank, picker);
  const all = card.querySelector('.all');
  const remove = card.querySelector('.remove');
  card.querySelector('fieldset').setAttribute('aria-label', name + ' photo selection');
  card.onchange = event => {
    if (event.target.type !== 'checkbox') return;
    const boxes = [...card.querySelectorAll('li input')];
    if (event.target === all) boxes.forEach(box => { box.checked = all.checked; });
    const count = boxes.filter(box => box.checked).length;
    all.checked = count === boxes.length && count > 0;
    all.indeterminate = count > 0 && count < boxes.length;
    remove.disabled = !count;
    remove.textContent = count ? 'Delete selected (' + count + ')' : 'Delete selected';
  };
  remove.onclick = () => deleteSelected(tank);
  cards[tank] = card;
  document.querySelector('#tanks').append(card);
}

async function refresh() {
  const version = ++revision;
  const selected = date.value;
  download.disabled = true;
  for (const card of Object.values(cards)) {
    card.querySelector('button').disabled = busy || !selected;
    card.querySelector('summary').textContent = selected ? 'Loading photos…' : 'Choose a date';
    card.querySelector('ul').replaceChildren();
    card.querySelector('fieldset').hidden = true;
    card.querySelector('.all').checked = card.querySelector('.all').indeterminate = false;
    card.querySelector('.remove').disabled = true;
    card.querySelector('.remove').textContent = 'Delete selected';
  }
  if (!selected) return;
  try {
    const [dates, files] = await Promise.all([request(api), request(api + '/' + selected)]);
    if (version !== revision) return;
    saved.replaceChildren(new Option('Choose a saved date', ''), ...dates.map(d => new Option(d, d)));
    saved.value = dates.includes(selected) ? selected : '';
    for (const [tank, names] of Object.entries(files)) {
      const card = cards[tank];
      card.querySelector('fieldset').hidden = !names.length;
      card.querySelector('summary').textContent = names.length + (names.length === 1 ? ' saved photo' : ' saved photos');
      for (const name of names) {
        const li = document.createElement('li');
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.value = name;
        label.append(box, name);
        li.append(label);
        card.querySelector('ul').append(li);
      }
    }
    download.disabled = busy || !Object.values(files).some(names => names.length);
  } catch (err) {
    if (version !== revision) return;
    for (const card of Object.values(cards)) card.querySelector('summary').textContent = 'Photo list unavailable';
    statusLine.textContent += '\n' + err.message;
  }
}

function lockControls(locked) {
  busy = date.disabled = saved.disabled = locked;
  download.disabled = true;
  for (const card of Object.values(cards)) {
    card.querySelector('button').disabled = locked;
    card.querySelector('fieldset').disabled = locked;
  }
}

async function deleteSelected(tank) {
  const selected = date.value;
  const names = [...cards[tank].querySelectorAll('li input:checked')].map(box => box.value);
  if (busy || !names.length) return;
  const count = names.length + (names.length === 1 ? ' photo' : ' photos');
  if (!confirm('Permanently delete ' + count + ' from ' + tanks[tank] + ' for ' + selected + '?')) return;
  lockControls(true);
  try {
    const result = await request(api + '/' + selected + '/' + tank, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names })
    });
    statusLine.textContent = 'Deleted ' + result.deleted + ' of ' + count + ' from ' + tanks[tank] + ' for ' + selected + '.';
  } catch (err) { statusLine.textContent = err.message; }
  finally { lockControls(false); await refresh(); }
}

function sendPhoto(url, photo) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.responseType = 'json';
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total) progress.value = 100 * event.loaded / event.total;
    };
    xhr.upload.onload = () => {
      progress.value = 100;
      detail.textContent += '\nSaving on server…';
    };
    xhr.onload = () => {
      if (xhr.status === 201 && xhr.response?.filename) resolve();
      else reject(new Error(xhr.response?.error || 'The server could not confirm the upload.'));
    };
    xhr.onerror = xhr.onabort = () => reject(new Error('Connection interrupted. Check the saved photo list.'));
    xhr.send(photo);
  });
}

async function upload(tank, picker) {
  const photos = Array.from(picker.files);
  if (busy || !photos.length || !date.value) return;
  const selected = date.value;
  lockControls(true);
  title.textContent = 'Uploading photos';
  dialog.querySelector('#uploadDestination').textContent = tanks[tank] + ' · ' + selected;
  dialog.querySelector('#uploadResult').textContent = '';
  detail.textContent = '';
  progress.hidden = false;
  done.hidden = true;
  progress.value = 0;
  dialog.showModal();
  const failures = [];
  for (const [index, photo] of photos.entries()) {
    detail.textContent = 'Photo ' + (index + 1) + ' of ' + photos.length + ' · ' + photo.name;
    progress.value = 0;
    try {
      if (photo.size > 32 * 1024 * 1024) throw new Error('Exceeds 32 MB.');
      await sendPhoto(api + '/' + selected + '/' + tank + '?name=' + encodeURIComponent(photo.name), photo);
    } catch (err) { failures.push(photo.name + ' — ' + err.message); }
  }
  picker.value = '';
  statusLine.textContent = ['Saved ' + (photos.length - failures.length) + ' of ' + photos.length + ' to ' + tanks[tank] + '.', ...failures].join('\n');
  title.textContent = failures.length ? 'Upload issues' : 'Upload complete';
  detail.textContent = statusLine.textContent.split('\n')[0];
  dialog.querySelector('#uploadResult').textContent = failures.join('\n');
  progress.hidden = true;
  done.hidden = false;
  done.focus();
  lockControls(false);
  await refresh();
}

date.onchange = () => { statusLine.textContent = ''; refresh(); };
saved.onchange = () => { if (saved.value) { date.value = saved.value; date.onchange(); } };
download.onclick = () => location.assign(api + '/' + date.value + '/download');
const today = new Date();
date.value = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
refresh();
