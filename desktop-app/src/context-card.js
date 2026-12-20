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

function locations(row, multiple) {
  return row.boxes.map((box) => position(box, multiple)).join('     /     ');
}

export function instructionText({ screens, rows, overall }) {
  const sizes = screens
    .map(({ width, height }, i) => (screens.length > 1 ? 'S' + (i + 1) + ' ' : '') + width + ' × ' + height)
    .join(', ');
  const header = 'UI changes · ' + sizes + ' px · coordinates from the top left';
  return [
    header,
    overall,
    ...rows.map((row) => row.number + '. ' + row.text + '\n   ' + locations(row, screens.length > 1)),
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

export async function contextPng({ screens, rows, overall }) {
  const multi = screens.length > 1;
  const tooLarge = 'Too much for one PNG. Copy instructions or use a smaller selection.';
  if (!screens.length || screens.length > 4) throw Error(tooLarge);
  const columns = screens.length > 2 ? 2 : 1;
  const width = multi ? 1920 : Math.min(2160, Math.max(1000, screens[0].width));
  const unit = width / 1200;
  const gap = multi ? 12 : 0;
  const colWidth = (width - gap * (columns - 1)) / columns;
  const limit = multi ? 1230 : 2800;
  const frames = screens.map((shot, i) => {
    const scale = Math.min(colWidth / shot.width, limit / shot.height, 1.5);
    if (!Number.isFinite(scale) || scale <= 0) throw Error('Missing screenshot size.');
    return {
      left: (i % columns) * (colWidth + gap),
      width: Math.max(1, Math.round(shot.width * scale)),
      height: Math.max(1, Math.round(shot.height * scale)),
    };
  });
  let y = 0;
  for (let i = 0; i < frames.length; i += columns) {
    const row = frames.slice(i, i + columns);
    for (const cell of row) cell.y = y;
    y += Math.max(...row.map((cell) => cell.height)) + (multi ? 60 : 0) + gap;
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '600 ' + 28 * unit + 'px ' + ui;
  const mono = 18 * unit + 'px Consolas, monospace';
  const records = overall ? [{ number: null, text: overall, boxes: [] }, ...rows] : rows;
  if (!records.length) throw Error('Add an instruction first.');
  const blocks = [];
  for (const record of records) {
    const top = y;
    ctx.font = font;
    const copy = wrap(ctx, record.text, 1060 * unit);
    ctx.font = mono;
    const coords = record.boxes.length ? wrap(ctx, locations(record, multi), 1060 * unit) : [];
    y += unit * (46 + copy.length * 36 + (coords.length ? 6 + coords.length * 25 : 0));
    if (y > 6500 || y * width > 13500000) throw Error(tooLarge);
    blocks.push({ top, copy, coords, number: record.number });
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
          cell.left + 20,
          cell.y + 39,
        );
      }
      const image = await screen.render();
      try {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          image,
          Math.round(cell.left + (colWidth - cell.width) / 2),
          cell.y + (multi ? 60 : 0),
          cell.width,
          cell.height,
        );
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
