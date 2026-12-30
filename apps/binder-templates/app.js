'use strict';
const byId = id => document.getElementById(id);
const form = document.querySelector('form');
const { start, end, range, size, width } = form.elements;
start.placeholder = 'e.g. ' + new Date().getFullYear();
const measure = document.createElement('canvas').getContext('2d');

const artworkFont = getComputedStyle(byId('cover')).fontFamily;
new FontFace('AptosCheck', 'local("Aptos Bold"), local("Aptos-Bold")').load()
  .catch(() => { byId('fontNote').hidden = false; });

// Coordinates are points. Wrap words and shrink until every line fits.
function fit(group, title, x, y, available, height, maxSize, maxLines) {
  if (!title) {
    group.replaceChildren();
    return;
  }
  let lines, font;
  for (font = maxSize; font >= 3; font--) {
    measure.font = '700 ' + font + 'px ' + artworkFont;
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

// Ring size is only an estimate. Leave total clearance across both edges,
// with a smaller allowance for narrow pockets to keep the text readable.
function insertWidth() {
  const measured = size.value === 'pocket';
  const exact = size.value === 'custom';
  byId('custom').hidden = width.disabled = !(measured || exact);
  width.min = exact ? '.375' : '.5';
  form.querySelector('[for=width]').textContent = measured ? 'Inside pocket width (inches)' : 'Insert width (inches)';
  const base = width.disabled ? Number(size.value) : width.valueAsNumber;
  if (!width.checkValidity()) {
    byId('fitNote').textContent = 'Enter a width from ' + Number(width.min) + ' to 7 inches to update the preview.';
    return null;
  }
  const clearance = exact ? 0 : base < 1 ? 1 / 16 : 1 / 8;
  const cut = Number((base - clearance).toFixed(6));
  const allowance = base < 1 ? '¹⁄₁₆' : '⅛';
  byId('fitNote').textContent = exact ? 'Prints at the exact width entered.' :
    'Cut width is ' + cut + ' in, allowing ' + allowance + ' in of clearance' +
    (measured ? '.' : ' if the pocket matches the binder size.');
  return cut;
}

function render() {
  const scheme = byId('scheme').selectedOptions[0];
  document.documentElement.style.setProperty('--binder-color', scheme.value);
  const cut = insertWidth();
  byId('through').hidden = end.disabled = !range.checked;
  start.required = range.checked;
  form.querySelector('[for=start]').textContent = range.checked ? 'Start year' : 'Year (optional)';
  end.setCustomValidity(range.checked && end.value.length === 4 && +end.value < +start.value
    ? 'Enter an end year on or after the start year.' : '');
  const inches = cut ?? 2;
  const title = byId('title').value.trim() || 'Binder Title';
  const subtitle = byId('subtitle').value.trim();
  const department = byId('department').value.trim().toUpperCase();
  const first = start.value || (range.checked ? 'YYYY' : '');
  const last = end.value || 'YYYY';
  const years = range.checked ? first + '–' + last : first;
  fit(byId('coverDepartment'), department, 306, 180, 490, 42, 16, 2);
  const center = years ? 355 : 416;
  fit(byId('coverTitle'), title, 306, center - (subtitle ? 32 : 0), 510, subtitle ? 174 : 228, 60, 5);
  fit(byId('coverSubtitle'), subtitle, 306, center + 95, 490, 65, 26, 2);
  byId('coverRule').style.display = years ? '' : 'none';
  byId('coverYear').textContent = years;

  const w = inches * 72;
  byId('spine').setAttribute('viewBox', '0 0 ' + w + ' 756');
  document.documentElement.style.setProperty('--width', inches + 'in');
  document.documentElement.style.setProperty('--ratio', w / 756 * 792 / 612);
  byId('dimensions').textContent = cut === null ? 'Sample' : inches + ' × 10.5 in';
  const mark = Math.min(w * .8, 110);
  const logo = byId('logo');
  logo.setAttribute('x', (w - mark) / 2);
  logo.setAttribute('y', 16);
  logo.setAttribute('width', mark);
  logo.setAttribute('height', mark * 1.11);
  const top = 32 + mark * 1.11;
  const stack = range.checked && inches < 1.75;
  const bottom = years ? (stack ? 664 : 686) : 736;
  byId('rules').setAttribute('d', [top, bottom].map(y => 'M3 ' + y + 'h' + (w - 6)).join(' '));
  const label = byId('spineLabel');
  label.setAttribute('transform', 'translate(' + w / 2 + ' ' + (top + bottom) / 2 + ') rotate(90)');
  const length = bottom - top - 32;
  const band = Math.min(w * .84, 150);
  fit(byId('spineTitle'), title, 0, subtitle ? -band * .19 : 0, length, subtitle ? band * .6 : w * .84, 64, 3);
  fit(byId('spineSubtitle'), subtitle, 0, band * .32, length, band * .33, 28, 2);
  fit(byId('spineYear'), stack ? [first, '–', last] : years, w / 2, (bottom + 748) / 2,
    w * .88, 756 - bottom - 16, 36, stack ? 3 : 1);
}

size.addEventListener('input', () => { width.value = ''; });
form.addEventListener('input', render);
form.addEventListener('submit', event => {
  event.preventDefault();
  render();
  window.print();
});
render();
document.fonts.ready.then(render);
