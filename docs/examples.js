import { copyContextImage } from './lib/context-card.js';

const examples = {
  field: {
    name: 'Particles',
    title: 'Edit the core. Keep the ring.',
    explain: 'Two marks separate a pointer effect from an area that must stay unchanged.',
    notes: ['Repel core dots within 160px of cursor.', 'Keep the marked part of the ring unchanged.'],
    try: 'Move the pointer or drag across the blue core.',
    before: 'The original particle field ignores pointer movement.',
    size: [900, 900],
    time: 1.3,
  },
  alloy: {
    name: 'Lighting',
    title: 'Change the light. Keep the steel.',
    explain: 'The target is a material inside one canvas. The second mark protects the metal beside it.',
    notes: ['All cyan seams to amber. Same speed.', 'Keep the marked steel unchanged.'],
    try: 'Drag to rotate the sculpture. Compare the illuminated seams.',
    before: 'The original seams are cyan. Drag to rotate.',
    size: [930, 930],
    time: 1.3,
  },
  survey: {
    name: 'Terrain',
    title: 'Hold to reveal contours.',
    explain: 'A screenshot can specify an interaction as well as a color or position.',
    notes: ['Hold Space for terrain contours.', 'Keep the marked sky unchanged.'],
    try: 'Press and hold the landscape. Or focus it and hold Space.',
    before: 'The original terrain has no contour overlay.',
    size: [960, 960],
    time: 1.8,
  },
  tone: {
    name: 'Breakpoints',
    title: 'One edit across three layouts.',
    explain:
      'The same control moves to the bottom on mobile. Apply elsewhere links its three positions to one instruction.',
    notes: ['Copy CSS on click. Confirm inline.'],
    labels: ['×3'],
    try: 'Try Copy CSS, then change the viewport and repeat.',
    before: 'The original Export button downloads a PNG.',
    size: [1120, 708],
    sizes: [
      [1120, 708],
      [760, 780],
      [420, 830],
    ],
  },
  orbit: {
    name: 'Playback',
    title: 'Move playback to the top.',
    explain: 'A source box and a destination box describe the position. The note preserves the behavior.',
    notes: ['Move the controls to the blue box. Keep Space to play.'],
    try: 'Click Play to hear the loop. Space toggles playback.',
    before: 'The controls start below the waveform. Play enables sound.',
    size: [1100, 720],
  },
  trace: {
    name: 'Chart',
    title: 'Add a hover state.',
    explain: 'One mark identifies the chart and one sentence defines what the tooltip should show.',
    notes: ['Show ms and time on hover.'],
    try: 'Move across the plot or tap the highest spike.',
    before: 'The original chart shows the line without a tooltip.',
    size: [1080, 675],
  },
};
const el = (id) => document.getElementById(id);
const stage = el('stage');
const modes = [...el('modes').querySelectorAll('button')];
const views = { starter: 'Original', context: 'Marked PNG', result: 'Result' };
const preference = matchMedia('(prefers-reduced-motion: reduce)');
let project, example, screen, paused, view;
const notice = (message) => {
  el('feedback').textContent = message;
};
const folder = () => 'examples/' + project + '/';

function fit() {
  const frame = stage.querySelector('iframe');
  if (!frame) return;
  const w = Number(frame.width),
    h = Number(frame.height);
  const zoom = Math.min(stage.clientWidth / w, stage.clientHeight / h);
  frame.style.transform = 'translate(-50%,-50%) scale(' + zoom + ')';
}
new ResizeObserver(fit).observe(stage);
function setView(next) {
  view = next;
  const path = folder();
  for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  el('layout').hidden = !example.sizes || view === 'context';
  el('motion').hidden = !example.time || view === 'context';
  el('motion').textContent = paused ? 'Play motion' : 'Still frame';
  el('try').textContent =
    view === 'context'
      ? 'This is the PNG from Copy context. Open full size to inspect it.'
      : view === 'starter'
        ? example.before
        : example.try;
  if (paused && example.time && view !== 'context')
    el('try').textContent = 'Still frame. Select Play motion to resume the interaction.';
  stage.replaceChildren();
  notice('');
  if (view === 'context') {
    const image = document.createElement('img');
    image.alt = example.title + ' ' + example.notes.join(' ');
    image.src = path + 'context.png';
    image.onerror = () => notice('Could not load this image. Try again when connected.');
    el('expand').href = image.src;
    stage.append(image);
    return;
  }
  const item = document.createElement('iframe');
  const [w, h] = example.sizes?.[screen] || example.size;
  item.title = example.title + ' ' + views[view];
  item.width = w;
  item.height = h;
  item.loading = 'eager';
  item.referrerPolicy = 'no-referrer';
  // Only the built-in color tool writes CSS to the clipboard. All other
  // examples run with a sandboxed origin and cannot read the parent page.
  if (project !== 'tone') item.setAttribute('sandbox', 'allow-scripts allow-downloads');
  item.src = path + view + '.html' + (paused && example.time ? '?at=' + example.time : '');
  el('expand').href = item.src;
  stage.append(item);
  fit();
}
function route() {
  const slug = location.hash.slice(1);
  project = Object.hasOwn(examples, slug) ? slug : 'field';
  example = examples[project];
  paused = preference.matches;
  screen = 0;
  document.title = example.title + ' · Annotator Desk';
  for (const item of el('cases').children) {
    if (item.hash === '#' + project) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  el('layout').selectedIndex = 0;
  el('title').textContent = example.title;
  el('explain').textContent = example.explain;
  el('instructions').replaceChildren(
    ...example.notes.map((text, i) => {
      const row = document.createElement('p'),
        number = document.createElement('b');
      number.textContent = example.labels?.[i] || String(i + 1);
      row.append(number, text);
      return row;
    }),
  );
  el('save').href = folder() + 'context.png';
  el('save').download = project + '-context.png';
  el('source').href = folder() + 'starter.html';
  el('source').download = project + '.html';
  setView('result');
}
for (const [slug, entry] of Object.entries(examples)) {
  const link = document.createElement('a');
  link.href = '#' + slug;
  link.textContent = entry.name;
  el('cases').append(link);
}
for (const button of modes) button.onclick = () => setView(button.dataset.view);
el('layout').onchange = (e) => {
  screen = e.target.selectedIndex;
  setView(view);
};
el('motion').onclick = () => {
  paused = !paused;
  setView(view);
};
el('share').onclick = async () => {
  const url = new URL('examples.html', location.href);
  url.hash = project;
  try {
    await navigator.clipboard.writeText(url.href);
    notice('Example link copied.');
  } catch {
    notice('Copy the link from the address bar. ' + url.href);
  }
};
el('copy').onclick = async () => {
  const id = project;
  const url = folder() + 'context.png';
  const button = el('copy');
  button.disabled = true;
  notice('Preparing PNG…');
  try {
    await copyContextImage(async () => {
      const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw Error('Missing example.');
      return response.blob();
    }, navigator.clipboard);
    notice(examples[id].name + ' copied. Paste into an image-capable coding chat.');
  } catch {
    notice('Use Save PNG and attach it to your coding chat.');
  } finally {
    button.disabled = false;
  }
};
window.addEventListener('hashchange', route);
preference.addEventListener('change', () => {
  paused = preference.matches;
  setView(view);
});
route();
