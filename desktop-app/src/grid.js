// Grid geometry stays relative to its parent box, including after resize/crop.
export function normalizeGrid(value) {
  const count = number => Math.max(1, Math.min(24, Math.round(Number(number) || 1)));
  const grid = { columns: count(value?.columns), rows: count(value?.rows) };
  for (const [key, count] of [['columnStops', grid.columns], ['rowStops', grid.rows]]) {
    const stops = value?.[key];
    if (!Array.isArray(stops) || stops.length !== count - 1 || !stops.length) continue;
    const all = [0, ...stops, 1];
    if (all.some((stop, i) => !Number.isFinite(stop) || (i && stop - all[i - 1] < .005 - 1e-8))) continue;
    if (stops.some((stop, i) => Math.abs(stop - (i + 1) / count) > 1e-6)) grid[key] = [...stops];
  }
  for (const [key, count] of [['columnLabels', grid.columns], ['rowLabels', grid.rows]]) {
    if (!Array.isArray(value?.[key])) continue;
    const labels = Array.from({ length: count }, (_, index) => typeof value[key][index] === 'string'
      ? [...value[key][index].replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 80).join('') : '');
    if (labels.some(Boolean)) grid[key] = labels;
  }
  return grid.columns > 1 || grid.rows > 1 ? grid : null;
}

export function gridStops(value, axis) {
  const grid = normalizeGrid(value);
  if (!grid) return [];
  const count = axis === 'column' ? grid.columns : grid.rows;
  return grid[axis === 'column' ? 'columnStops' : 'rowStops'] || Array.from({ length: count - 1 }, (_, i) => (i + 1) / count);
}

export function moveGridStop(value, axis, index, position) {
  const grid = normalizeGrid(value);
  const stops = gridStops(grid, axis);
  if (!grid || index < 0 || index >= stops.length || !Number.isFinite(position)) return grid;
  stops[index] = Math.max((stops[index - 1] ?? 0) + .005, Math.min((stops[index + 1] ?? 1) - .005, position));
  return normalizeGrid({ ...grid, [axis === 'column' ? 'columnStops' : 'rowStops']: stops });
}

export function gridSegments(rect, value) {
  const grid = normalizeGrid(value);
  if (!grid) return [];
  const lines = [];
  for (const stop of gridStops(grid, 'column')) {
    const x = rect.x + rect.width * stop;
    lines.push([x, rect.y, x, rect.y + rect.height]);
  }
  for (const stop of gridStops(grid, 'row')) {
    const y = rect.y + rect.height * stop;
    lines.push([rect.x, y, rect.x + rect.width, y]);
  }
  return lines;
}

export function gridInstruction(value, area = 'marked area') {
  const grid = normalizeGrid(value);
  if (!grid) return '';
  const proportions = axis => {
    const all = [0, ...gridStops(grid, axis), 1];
    return all.slice(1).map((stop, i) => `${Math.round((stop - all[i]) * 1000) / 10}%`).join(', ');
  };
  const columns = grid.columnStops ? `${grid.columns} columns (widths approximately ${proportions('column')})` : `${grid.columns} equal-width column${grid.columns === 1 ? '' : 's'}`;
  const rows = grid.rowStops ? `${grid.rows} rows (heights approximately ${proportions('row')})` : `${grid.rows} equal-height row${grid.rows === 1 ? '' : 's'}`;
  const labels = [];
  if (grid.columnLabels) labels.push(`Column labels (left to right): ${grid.columnLabels.map(label => label ? JSON.stringify(label) : '(unlabeled)').join(', ')}.`);
  if (grid.rowLabels) labels.push(`Row labels (top to bottom): ${grid.rowLabels.map(label => label ? JSON.stringify(label) : '(unlabeled)').join(', ')}.`);
  return [`Arrange the ${area} into ${columns} and ${rows}.`, ...labels].join(' ');
}

function fittedLabel(text, width, fontSize, padding) {
  const limit = Math.max(0, (width - 2 * padding) / fontSize);
  const units = character => /[ilI1.,' ]/.test(character) ? .32 : /[MW@#%]/.test(character) || character.codePointAt(0) > 255 ? 1 : .65;
  const characters = [...text];
  if (characters.reduce((total, character) => total + units(character), 0) <= limit + 1e-6) return text;
  let result = '', used = .8;
  for (const character of characters) {
    if (used + units(character) > limit + 1e-6) break;
    result += character; used += units(character);
  }
  return result ? result + '…' : '…';
}

// Shared chip geometry lets the SVG editor and raster exports place labels
// consistently. Every chip stays within its column/row and parent rectangle.
export function gridLabelGeometry(rect, value, { scale = 1 } = {}) {
  const grid = normalizeGrid(value);
  if (!grid || !rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return [];
  const unit = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const columns = [0, ...gridStops(grid, 'column'), 1], rows = [0, ...gridStops(grid, 'row'), 1];
  const result = [], inset = Math.min(4 * unit, rect.width / 16, rect.height / 16);
  const chip = (axis, index, text, left, top, availableWidth, availableHeight, center) => {
    if (!text || availableWidth <= 0 || availableHeight <= 0) return null;
    const padding = Math.min(4 * unit, availableHeight * .15);
    const fontSize = Math.min(14 * unit, availableHeight - 2 * padding);
    if (fontSize < 7 * unit || availableWidth < fontSize * 1.6) return null;
    const textWidth = [...text].reduce((total, character) => total + ((/[MW@#%]/.test(character) || character.codePointAt(0) > 255) ? 1 : .65) * fontSize, 0);
    const width = Math.min(availableWidth, textWidth + 2 * padding), height = fontSize + 2 * padding;
    return { axis, index, text, displayText: fittedLabel(text, width, fontSize, padding),
      x: center ? left + (availableWidth - width) / 2 : left, y: top + (availableHeight - height) / 2,
      width, height, fontSize, padding };
  };
  const firstRowHeight = rect.height * (rows[1] - rows[0]);
  const columnHeight = Math.min(22 * unit, firstRowHeight - inset * 2);
  for (let index = 0; index < grid.columns; index++) {
    const left = rect.x + rect.width * columns[index] + inset;
    const availableWidth = rect.width * (columns[index + 1] - columns[index]) - 2 * inset;
    const label = chip('column', index, grid.columnLabels?.[index], left, rect.y + inset, availableWidth, columnHeight, true);
    if (label) result.push(label);
  }
  const columnBand = result.some(label => label.axis === 'column') ? Math.max(0, columnHeight) + inset : 0;
  const firstColumnWidth = rect.width * (columns[1] - columns[0]);
  for (let index = 0; index < grid.rows; index++) {
    const rowTop = rect.y + rect.height * rows[index];
    const rowHeight = rect.height * (rows[index + 1] - rows[index]);
    const offset = index === 0 ? columnBand : 0;
    const label = chip('row', index, grid.rowLabels?.[index], rect.x + inset, rowTop + inset + offset,
      firstColumnWidth - 2 * inset, rowHeight - 2 * inset - offset, false);
    if (label) result.push(label);
  }
  return result;
}

export function drawGrid(context, rect, grid, { color = '#ff3d61', scale = 1 } = {}) {
  const segments = gridSegments(rect, grid);
  if (!segments.length) return;
  context.save(); context.strokeStyle = color; context.lineWidth = 2 * scale; context.setLineDash([]);
  context.beginPath();
  for (const [x1, y1, x2, y2] of segments) { context.moveTo(x1, y1); context.lineTo(x2, y2); }
  context.stroke(); context.restore();
  for (const label of gridLabelGeometry(rect, grid, { scale })) {
    context.save(); context.beginPath(); context.rect(label.x, label.y, label.width, label.height); context.clip();
    context.fillStyle = 'rgba(12, 17, 29, .9)'; context.fillRect(label.x, label.y, label.width, label.height);
    context.strokeStyle = color; context.lineWidth = Math.max(.75, scale); context.strokeRect(label.x, label.y, label.width, label.height);
    context.font = `600 ${label.fontSize}px "Segoe UI", Arial, sans-serif`;
    context.fillStyle = '#f5f7ff'; context.textBaseline = 'middle'; context.textAlign = 'left';
    context.fillText(label.displayText, label.x + label.padding, label.y + label.height / 2);
    context.restore();
  }
}
