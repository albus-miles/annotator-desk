// One small, local stroke set. Buttons keep their names when captions collapse.
const paths = {
  undo:'M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2',
  redo:'m15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2',
  clear:'m3 15 11-12 7 7-10 11H8zM9 9l7 7m-5 5h10',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7',
  select:'m4 3 16 9-7 1-3 7zM13 13l6 7',
  rectangle:'M8 4h8m4 4v8m-4 4H8m-4-4V8M2.5 2.5h4v4h-4zm15 0h4v4h-4zm0 15h4v4h-4zm-15 0h4v4h-4z',
  move:'M3 3h8v8H3zm10 10h8v8h-8zm3-10q5 0 5 5m-3-2 3 3 2-3M3 16q0 5 5 5',
  measure:'M2 15 15 2l7 7L9 22zM6 11l3 3m0-6 2 2m1-5 3 3',
  remove:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M8 8l8 8m0-8-8 8',
  crop:'M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14',
  more:'M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  outline:'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2z',
  highlight:'m14 3 7 7-10 10-7-7zM7 16l-4 5h6l1-2M11 6l7 7',
  blur:'M5 5h.1M12 5h.1M19 5h.1M5 12h.1M12 12h.1M19 12h.1M5 19h.1M12 19h.1M19 19h.1',
  group:'M9 5h10v10M5 9h10v10H5zM3 7h4v4H3zm10 10h4v4h-4zM17 3h4v4h-4z',
  add:'M4 4h16v16H4zm4 8h8m-4-4v8',
  replace:'M4 8h15l-4-4m5 12H5l4 4',
  behavior:'M13 2 4 14h7l-1 8 10-13h-8z',
  keep:'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM8 12l3 3 5-6',
  navigate:'M3 3h7v7H3zm11 11h7v7h-7zM6 13v2q0 3 3 3h2m-2-2 2 2-2 2',
  plus:'M5 12h14M12 5v14',
  minus:'M5 12h14',
  arrow:'M4 12h15m-6-6 6 6-6 6',
  up:'M12 20V4m-6 6 6-6 6 6',
  down:'M12 4v16m-6-6 6 6 6-6',
  previous:'m15 5-7 7 7 7',
  next:'m9 5 7 7-7 7',
  close:'m6 6 12 12M18 6 6 18',
  search:'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM16 16l5 5',
  zoom:'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM16 16l5 5M7.5 10.5h6m-3-3v6',
  fit:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  panel:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M14 4v16',
  eye:'M2 12q10-15 20 0-10 15-20 0zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  align:'M4 3v18M8 6h12v4H8zm0 8h8v4H8z',
  mockup:'m12 3 10 5-10 5L2 8zm-10 9 10 5 10-5M2 16l10 5 10-5',
  review:'M4 5h16q1 0 1 1v12q0 1-1 1H4q-1 0-1-1V6q0-1 1-1M12 3v18M6 12h3m6 0h3',
  check:'m4 12 5 5L20 6',
  list:'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  tiles:'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  folder:'M3 6V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 4h18',
  image:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zM3 17l5-5 4 4 3-3 6 6M15 8h.7',
  camera:'M3 7h4l2-3h6l2 3h4q1 0 1 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 1-2zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0z',
  paste:'M9 4h6v4H9zM8 5H5q-1 0-1 1v14q0 1 1 1h14q1 0 1-1V6q0-1-1-1h-3M9 12h6m-6 4h4',
  copy:'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2zM15 4q0-1-2-1H5q-2 0-2 2v8q0 2 1 2',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  upload:'M12 15V3m-5 5 5-5 5 5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  note:'M4 4h16v11l-5 5H4zm11 16v-5h5M8 9h8m-8 3h4',
  edit:'m4 16 12-12q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4',
  filter:'M3 5h18M6 12h12M9 19h6',
  focus:'M12 3v4m0 10v4M3 12h4m10 0h4M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  link:'M9 8l3-3a5 5 0 0 1 7 7l-3 3m-1 1-3 3a5 5 0 0 1-7-7l3-3m0 7 8-8',
  order:'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
  repeat:'M4 11V8a2 2 0 0 1 2-2h13l-3-3m4 10v3a2 2 0 0 1-2 2H5l3 3M19 6l-3 3M5 18l3-3',
  grid:'M4 4h16v16H4zm0 8h16M12 4v16',
  columns:'M2 5h20v14H2zm5 0v14m5-14v14m5-14v14',
  settings:'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0zM18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0z',
  refresh:'M20 5v6h-6m6 0a8 8 0 1 0-2 7',
  lock:'M6 10h12q1 0 1 1v9q0 1-1 1H6q-1 0-1-1v-9q0-1 1-1zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2',
  keyboard:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2zM6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M9 15h6',
  compact:'M4 5h16M4 12h16M4 19h16',
  expand:'M4 6h16v4H4zm0 8h16v4H4z',
  alert:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v6m0 3v.2'
};
const ns='http://www.w3.org/2000/svg';
const templates = new Map();
export function icon(name) {
  if (!paths[name]) throw Error('Missing control icon '+name);
  if (!templates.has(name)) {
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('class','glyph');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    if(name==='order'||name==='blur') svg.style.strokeWidth=3.4;
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',paths[name]);
    svg.append(path);
    templates.set(name,svg);
  }
  return templates.get(name).cloneNode(true);
}

export function iconButton(button, name, label, tip=label) {
  button.replaceChildren(icon(name));
  button.setAttribute('aria-label',label);
  button.title=tip;
  button.classList.add('symbol');
  return button;
}

export function decorate(root=document) {
  for(const button of root.querySelectorAll('[data-icon]')){
    const name=button.dataset.icon;
    if(button.hasAttribute('data-symbol')){
      const label=button.getAttribute('aria-label')||button.textContent.trim();
      iconButton(button,name,label,button.title||label);
    } else button.prepend(icon(name));
  }
}

decorate();


// Keep commands discoverable without a permanent caption under every icon.
// One floating hint serves the static toolbar and all dynamically added cards.
const hint = document.createElement('div');
hint.className = 'control-hint';
hint.setAttribute('aria-hidden','true');
hint.hidden = true;
document.body.append(hint);
let owner, timer;
function dismiss() {
  clearTimeout(timer);
  hint.hidden = true;
  owner = null;
}
function describe(button) {
  if (!button || button.disabled || button.closest('dialog')) return;
  if (button === owner) return;
  dismiss();
  owner=button;
  timer=setTimeout(()=>{
    if (!button.isConnected || button.disabled || button!==owner) return;
    const label=button.title || button.dataset.tip || button.getAttribute('aria-label');
    if (!label) return;
    if (button.title) {
      button.dataset.tip=button.title;
      button.removeAttribute('title');
    }
    const bounds=button.getBoundingClientRect();
    if(!bounds.width)return;
    hint.textContent=label;
    hint.hidden=false;
    const x=bounds.left+(bounds.width-hint.offsetWidth)/2;
    const above=bounds.top-hint.offsetHeight-7;
    hint.style.left=Math.max(6, Math.min(innerWidth-hint.offsetWidth-6,x))+'px';
    hint.style.top=(above>=5?above:bounds.bottom+7)+'px';
  }, 260);
}
for(const event of ['pointerover','focusin'])document.addEventListener(event,e=>{
  if (e.buttons || e.pointerType==='touch') return;
  const candidate=e.target.closest?.('.symbol, .box-controls summary');
  if (candidate && (event==='pointerover'||candidate.matches(':focus-visible'))) describe(candidate);
});
for(const event of ['pointerout','focusout'])document.addEventListener(event,e=>{
  if (owner?.contains(e.target) && !owner.contains(e.relatedTarget)) dismiss();
});
for(const event of ['pointerdown','keydown','dragstart','scroll'])document.addEventListener(event,dismiss,true);
window.addEventListener('blur',dismiss);
window.addEventListener('resize',dismiss);
