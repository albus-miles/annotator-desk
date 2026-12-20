import { normalizeGrid } from '../src/grid.js';

// The editor owns option/history updates. This helper keeps the current input
// nodes while committing labels, so typing and moving between fields stays easy.
export function appendGridLabelControls(card, { grid, groupNumber, onChange }) {
  let current = normalizeGrid(grid), counts = '';
  const details = document.createElement('details'); details.className = 'grid-label-controls';
  const summary = document.createElement('summary'); summary.textContent = 'Labels';
  const fields = document.createElement('div'); fields.className = 'grid-label-fields';
  const actions = document.createElement('div'); actions.className = 'grid-label-actions';
  const weekdays = document.createElement('button'); weekdays.type = 'button'; weekdays.className = 'redraw-button'; weekdays.textContent = 'Days of week';
  weekdays.title = 'Label columns Monday onward';
  const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'redraw-button'; clear.textContent = 'Clear labels';
  details.append(summary, fields, actions); actions.append(weekdays, clear); card.append(details);
  const inputs = new Map();
  function commit(next) {
    const normalized = normalizeGrid(next);
    if (JSON.stringify(normalized) === JSON.stringify(current)) return;
    current = normalized; updateSummary();
    onChange(current, { refresh: false });
  }
  function updateSummary() {
    const labelled = (current?.columnLabels?.filter(Boolean).length || 0) + (current?.rowLabels?.filter(Boolean).length || 0);
    summary.textContent = labelled ? `Labels · ${labelled}` : 'Labels';
    weekdays.hidden = !current || current.columns < 2 || current.columns > 7;
    clear.disabled = !labelled;
  }
  function update(next) {
    current = normalizeGrid(next); details.hidden = !current;
    const key = current ? `${current.columns}:${current.rows}` : '';
    if (counts !== key) {
      fields.replaceChildren(); inputs.clear(); counts = key;
      if (current) for (const [axis, count] of [['column', current.columns], ['row', current.rows]]) {
        for (let index = 0; index < count; index++) {
          const label = document.createElement('label'); label.textContent = `${axis === 'column' ? 'Column' : 'Row'} ${index + 1}`;
          const input = document.createElement('input'); input.type = 'text'; input.maxLength = 80;
          input.placeholder = axis === 'column' ? 'e.g. Monday' : 'e.g. Morning';
          input.setAttribute('aria-label', `${axis === 'column' ? 'Column' : 'Row'} ${index + 1} label for box ${groupNumber}`);
          input.addEventListener('change', () => {
            if (!current) return;
            const labelKey = axis === 'column' ? 'columnLabels' : 'rowLabels';
            const labels = Array.from({ length: current[axis === 'column' ? 'columns' : 'rows'] }, (_, i) => current[labelKey]?.[i] || '');
            labels[index] = input.value;
            commit({ ...current, [labelKey]: labels });
            input.value = current?.[labelKey]?.[index] || '';
          });
          label.append(input); fields.append(label); inputs.set(`${axis}:${index}`, input);
        }
      }
    }
    for (const [key, input] of inputs) {
      if (document.activeElement === input) continue;
      const [axis, index] = key.split(':'); input.value = current?.[axis === 'column' ? 'columnLabels' : 'rowLabels']?.[Number(index)] || '';
    }
    updateSummary();
  }
  weekdays.addEventListener('click', () => {
    if (!current) return;
    commit({ ...current, columnLabels: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].slice(0, current.columns) });
    update(current);
  });
  clear.addEventListener('click', () => {
    if (!current) return;
    const next = { ...current }; delete next.columnLabels; delete next.rowLabels; commit(next); update(current);
  });
  update(current);
  return { element: details, update };
}
