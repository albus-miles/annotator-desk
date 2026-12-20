// Portable visual instructions. The only inputs are current pixels, numbered
// regions and user-written notes. No page, history or file metadata is copied.
const ink = '#111215';
const orange = '#ff7952';
const ui = '"Segoe UI", Arial, sans-serif';

function position(box, multiple) {
  const prefix = multiple ? 'S' + box.screen + '  ' : '';
  const role = box.moveRole === 'source' ? 'From  ' : box.moveRole === 'destination' ? 'To  ' : '';
  return (
    prefix +
    role +
    'x ' +
    Math.round(box.x) +
    '   y ' +
    Math.round(box.y) +
    '   w ' +
    Math.round(box.width) +
    '   h ' +
    Math.round(box.height)
  );
}

// Linked targets retain their editor numbers. Only explicitly shared notes
// with identical resolved text can reuse an instruction.
function collectInstructions(rows) {
  const result = [];
  const shared = new Map();
  for (const row of rows) {
    const key = row.link ? JSON.stringify([row.link, row.text]) : null;
    const existing = key && shared.get(key);
    if (existing) {
      existing.targets.push(row);
    } else {
      const record = { text: row.text, targets: [row] };
      result.push(record);
      if (key) shared.set(key, record);
    }
  }
  return result;
}

function locations(targets, multiple) {
  return targets
    .map((row) => {
      const prefix = targets.length > 1 ? '#' + row.number + '   ' : '';
      return prefix + row.boxes.map((box) => position(box, multiple)).join('     /     ');
    })
    .join('\n');
}

export function instructionText({ screens, rows, overall }) {
  const sizes = screens
    .map(({ width, height }, i) => (screens.length > 1 ? 'S' + (i + 1) + ' ' : '') + width + ' × ' + height)
    .join(', ');
  const header = 'UI changes · ' + sizes + ' px · coordinates from the top left';
  return [
    header,
    overall,
    ...collectInstructions(rows).map(({ targets, text }) => {
      const title =
        targets.length === 1
          ? targets[0].number + '. '
          : 'Targets ' + targets.map((r) => r.number).join(', ') + ' · ';
      return title + text + '\n   ' + locations(targets, screens.length > 1).replaceAll('\n', '\n   ');
    }),
  ]
    .filter(Boolean)
    .join('\n\n');
}

// Break long selectors and URLs without splitting a surrogate pair.
function wrap(ctx, value, maxWidth) {
  const lines = [];
  for (const paragraph of value.split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (ctx.measureText(next).width <= maxWidth) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const letter of word) {
        if (line && ctx.measureText(line + letter).width > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += letter;
      }
    }
    lines.push(line);
  }
  return lines;
}

// Pack mixed screen sizes by aspect ratio. Equal-height rows let a phone sit
// next to a desktop without leaving a full empty panel in the copied image.
export function contextLayout(screens) {
  const gap = 12;
  const ratios = screens.map((s) => s.width / s.height);
  if (!screens.length || ratios.some((r) => !Number.isFinite(r) || r <= 0))
    throw Error('Missing screenshot size.');
  if (screens.length === 1) {
    const screen = screens[0];
    const width = Math.min(2160, Math.max(1000, screen.width));
    const scale = Math.min(width / screen.width, 2800 / screen.height, 1.5);
    const w = Math.max(1, Math.round(screen.width * scale));
    const height = Math.max(1, Math.round(screen.height * scale));
    return { width, height, frames: [{ left: Math.round((width - w) / 2), y: 0, width: w, height }] };
  }

  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const total = sum(ratios);
  let groups = [ratios];
  if ((screens.length === 2 && total > 2.55) || total > 3.5 || screens.length === 4) {
    let pick = 1;
    for (let i = 2; i < ratios.length; i++) {
      const imbalance = (n) => Math.abs(total - 2 * sum(ratios.slice(0, n)));
      if (imbalance(i) < imbalance(pick)) pick = i;
    }
    groups = [ratios.slice(0, pick), ratios.slice(pick)];
  }
  const width = screens.length === 2 ? 1920 : 2160;
  const frames = [];
  let y = 0;
  for (const row of groups) {
    const usable = width - gap * (row.length - 1);
    const height = Math.max(1, Math.floor(Math.min(groups.length === 1 ? 1750 : 1230, usable / sum(row))));
    let left = Math.round((usable - sum(row) * height) / 2);
    for (const ratio of row) {
      const w = Math.max(1, Math.floor(ratio * height));
      frames.push({ left, y, width: w, height });
      left += w + gap;
    }
    y += height + 60 + gap;
  }
  return { width, height: y, frames };
}

export async function contextPng({ screens, rows, overall }) {
  const multi = screens.length > 1;
  const tooLarge = 'Too much for one PNG. Copy instructions or use a smaller selection.';
  if (!screens.length || screens.length > 4) throw Error(tooLarge);
  const { width, height, frames } = contextLayout(screens);
  const unit = width / 1200;
  let y = height;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '600 ' + 28 * unit + 'px ' + ui;
  const mono = 18 * unit + 'px Consolas, monospace';
  const records = collectInstructions(rows);
  if (overall) records.unshift({ text: overall, targets: [] });
  if (!records.length) throw Error('Add an instruction first.');
  const blocks = [];
  for (const record of records) {
    const top = y;
    ctx.font = font;
    const copy = wrap(ctx, record.text, 1060 * unit);
    ctx.font = mono;
    const coords = record.targets.length ? wrap(ctx, locations(record.targets, multi), 1060 * unit) : [];
    y += unit * (46 + copy.length * 36 + (coords.length ? 6 + coords.length * 25 : 0));
    if (y > 6500 || y * width > 13500000) throw Error(tooLarge);
    const n = record.targets.length;
    const label = n > 1 ? '×' + n : (record.targets[0]?.number ?? null);
    blocks.push({ top, copy, coords, number: label });
  }
  canvas.width = width;
  canvas.height = Math.ceil(y);
  try {
    ctx.fillStyle = ink;
    ctx.fillRect(0, 0, width, canvas.height);
    for (const [i, screen] of screens.entries()) {
      const cell = frames[i];
      if (multi) {
        ctx.font = '600 24px ' + ui;
        ctx.fillStyle = '#d3d6db';
        ctx.fillText(
          'S' + (i + 1) + '     ' + screen.width + ' × ' + screen.height + ' px',
          cell.left + 4,
          cell.y + 39,
          Math.max(1, cell.width - 8),
        );
      }
      const image = await screen.render();
      try {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, cell.left, cell.y + (multi ? 60 : 0), cell.width, cell.height);
      } finally {
        image.width = image.height = 1;
      }
    }
    for (const { top, copy, coords, number } of blocks) {
      ctx.fillStyle = '#35363b';
      ctx.fillRect(0, top, width, Math.max(1, unit));
      const pad = 32 * unit,
        badge = 42 * unit;
      if (number !== null) {
        ctx.fillStyle = orange;
        ctx.beginPath();
        ctx.roundRect(pad, top + 20 * unit, badge, badge, 11 * unit);
        ctx.fill();
        ctx.font = '700 ' + 23 * unit + 'px ' + ui;
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.fillText(String(number), pad + badge / 2, top + 49 * unit, badge * 0.85);
        ctx.textAlign = 'left';
      }
      const left = number === null ? pad : 96 * unit;
      let baseline = top + 50 * unit;
      ctx.font = font;
      ctx.fillStyle = '#f6f7f9';
      for (const line of copy) {
        ctx.fillText(line, left, baseline);
        baseline += 36 * unit;
      }
      ctx.font = mono;
      ctx.fillStyle = '#b7becb';
      for (const line of coords) {
        ctx.fillText(line, left, baseline);
        baseline += 25 * unit;
      }
    }
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error(tooLarge))), 'image/png'),
    );
  } finally {
    canvas.width = canvas.height = 1;
  }
}

// The write must begin in the activation handler, even when PNG encoding takes
// longer than a browser's user-activation window.
export async function copyContextImage(makeImage, clipboard) {
  if (!clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw Error('Image copy is unavailable. Save the PNG to attach it.');
  }
  const pending = makeImage();
  try {
    await clipboard.write([new ClipboardItem({ 'image/png': pending })]);
  } catch {
    await pending;
    throw Error('Clipboard blocked. Save the PNG to attach it.');
  }
}

export function downloadContext(blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'UI-changes.png';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
