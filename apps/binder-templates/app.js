'use strict';
const byId = id => document.getElementById(id);
const form = document.querySelector('form');
const { start, end, range, size, width } = form.elements;
start.value = new Date().getFullYear();
const measure = document.createElement('canvas').getContext('2d');

// Coordinates are points. Wrap words and shrink until every line fits.
function fit(group, title, x, y, available, height, maxSize, maxLines) {
  let lines, font;
  for (font = maxSize; font >= 3; font--) {
    measure.font = '700 ' + font + 'px Inter, sans-serif';
    lines = Array.isArray(title) ? title : [''];
    for (const word of Array.isArray(title) ? [] : title.split(/\s+/)) {
      const next = (lines.at(-1) + ' ' + word).trim();
      if (lines.at(-1) && measure.measureText(next).width > available) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    if (lines.length <= maxLines && lines.length * font * 1.16 <= height &&
        lines.every(line => measure.measureText(line).width <= available)) break;
  }
  group.replaceChildren(...lines.map((line, i) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    node.textContent = line;
    node.setAttribute('font-size', font);
    node.setAttribute('x', x);
    node.setAttribute('y', y + font * (.35 + (i - (lines.length - 1) / 2) * 1.16));
    return node;
  }));
}

function render() {
  const custom = size.value === 'custom';
  byId('custom').hidden = width.disabled = !custom;
  byId('through').hidden = end.disabled = !range.checked;
  form.querySelector('[for=start]').textContent = range.checked ? 'Start year' : 'Year';
  end.setCustomValidity(range.checked && end.value.length === 4 && +end.value < +start.value
    ? 'Enter an end year on or after the start year.' : '');
  const inches = custom ? Math.min(6, Math.max(.5, +width.value)) : +size.value;
  const title = byId('title').value.trim() || 'Binder Title';
  const first = start.value || 'YYYY';
  const last = end.value || 'YYYY';
  const years = range.checked ? first + '–' + last : first;
  fit(byId('coverTitle'), title, 306, 355, 510, 228, 60, 5);
  byId('coverYear').textContent = years;

  const w = inches * 72;
  byId('spine').setAttribute('viewBox', '0 0 ' + w + ' 756');
  document.documentElement.style.setProperty('--width', inches + 'in');
  document.documentElement.style.setProperty('--ratio', w / 756 * 792 / 612);
  byId('dimensions').textContent = inches + ' × 10.5 in';
  const mark = Math.min(w * .8, 110);
  const logo = byId('logo');
  logo.setAttribute('x', (w - mark) / 2);
  logo.setAttribute('y', 16);
  logo.setAttribute('width', mark);
  logo.setAttribute('height', mark * 1.11);
  const top = 32 + mark * 1.11;
  const stack = range.checked && inches < 2;
  const bottom = stack ? 664 : 686;
  byId('rules').setAttribute('d', [top, bottom].map(y => 'M' + w * .21 + ' ' + y + 'h' + w * .58).join(' '));
  const label = byId('spineTitle');
  label.setAttribute('transform', 'translate(' + w / 2 + ' ' + (top + bottom) / 2 + ') rotate(90)');
  fit(label, title, 0, 0, bottom - top - 32, w * .84, 64, 3);
  fit(byId('spineYear'), stack ? [first, '–', last] : years, w / 2, (bottom + 748) / 2,
    w * .88, 756 - bottom - 16, 36, stack ? 3 : 1);
}

form.addEventListener('input', render);
form.addEventListener('submit', event => {
  event.preventDefault();
  render();
  window.print();
});
render();
document.fonts.ready.then(render);
