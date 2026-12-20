// Group boxes by the instruction they share in one pass. Retain their global
// numbers even if the editor is showing only the current screenshot.
export function collectCards(shapes, options) {
  const rows = new Map(), numbers = new Map();
  for (const [index, shape] of shapes.entries()) {
    const id = shape.groupId, change = options[id]?.changeId || id;
    if (!rows.has(change)) rows.set(change, { groupId:id, linked:[], boxIndices:[], numbers:[] });
    const row = rows.get(change);
    row.boxIndices.push(index);
    if (!numbers.has(id)) {
      numbers.set(id, numbers.size + 1);
      row.linked.push(id);
      row.numbers.push(numbers.size);
    }
  }
  return [...rows.values()];
}

// Move only the nodes whose position changed. Replacing the list makes
// Chromium drop focus, native text undo and in-progress input composition.
export function placeCards(list, cards) {
  const keep = new Set(cards);
  for (const previous of [...list.children]) {
    if (!keep.has(previous)) previous.remove();
  }
  let next = list.firstElementChild;
  for (const card of cards) {
    if (next === card) next = next.nextElementSibling;
    else if (card.parentNode === list && list.moveBefore) list.moveBefore(card, next);
    else list.insertBefore(card, next);
  }
}

// Retained single-box cards can change ordinal after drag, delete or Undo.
// Only controls owned by the editor are renumbered. Screenshot names and
// user-entered instructions are deliberately outside this update.
export function renumberCard(card, number) {
  const badge = card.querySelector('.region-number');
  badge.textContent = String(number);
  badge.title = 'Box ' + number;
  const show = card.querySelector('.show-box');
  show.title = 'Focus box ' + number;
  for (const el of card.querySelectorAll('.region-heading > button, .instruction-field textarea, .card-tools [aria-label]')) {
    const label = el.getAttribute('aria-label');
    if (label) el.setAttribute('aria-label', label.replace(/\b(box|item|note) \d+/i, '$1 '+number));
  }
}
