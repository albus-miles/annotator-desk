// Work in screenshot pixels, not display/zoom pixels. Millipixel precision
// removes pointer-transform floating noise without rounding a box to whole pixels.
export function measureBoxRatio({ width, height }) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const w = Math.round(width * 1000), h = Math.round(height * 1000);
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || !w || !h) return null;
  let a = w, b = h;
  while (b) { const remainder = a % b; a = b; b = remainder; }
  let exact = `${w / a}:${h / a}`;
  const value = width / height;
  const standards = [[1, 1], [2, 1], [3, 2], [4, 3], [5, 4], [16, 9], [16, 10], [21, 9], [32, 9]];
  const choices = standards.flatMap(([x, y]) => x === y ? [[x, y]] : [[x, y], [y, x]])
    .map(([x, y]) => ({ label: `${x}:${y}`, x, y, exact: w * y === h * x || Math.abs(width * y - height * x) <= Number.EPSILON * 8 * Math.max(width * y, height * x), error: Math.abs(value / (x / y) - 1) }))
    .sort((first, second) => first.error - second.error);
  const nearby = choices[0].error <= .01 ? choices[0] : null;
  if (nearby?.exact) { let x = nearby.x, y = nearby.y; while (y) { const r = x % y; x = y; y = r; } exact = `${nearby.x / x}:${nearby.y / x}`; }
  const label = nearby ? `${nearby.exact ? '' : '≈ '}${nearby.label}` : exact;
  const decimal = `${Number(value.toFixed(4))}:1`;
  const dimensions = `${w / 1000} × ${h / 1000} px`;
  return { label, exact, decimal, value, dimensions, approximate: !!nearby && !nearby.exact,
    copy: nearby?.exact ? nearby.label : nearby ? `${label} (measured ${exact}; ${decimal})` : exact };
}

export function drawMeasurementBox(start, end, bounds, preset = null) {
  const clamp = (n, max) => Math.max(0, Math.min(max, n));
  const x1 = clamp(start.x, bounds.width), y1 = clamp(start.y, bounds.height);
  const x2 = clamp(end.x, bounds.width), y2 = clamp(end.y, bounds.height);
  if (!preset) return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  const [w, h] = preset, left = end.x < x1, up = end.y < y1;
  const factor = Math.min(Math.max(Math.abs(end.x - x1) / w, Math.abs(end.y - y1) / h),
    (left ? x1 : bounds.width - x1) / w, (up ? y1 : bounds.height - y1) / h);
  return { x: left ? x1 - w * factor : x1, y: up ? y1 - h * factor : y1, width: w * factor, height: h * factor };
}

export function resizeBox(original, handle, dx, dy, bounds, min = 1) {
  const { x, y, width, height } = original, right = x + width, bottom = y + height;
  if (original.boxConstraints?.sizeLocked) return { x, y, width, height };
  if (!original.boxConstraints?.aspectLocked) {
    let left = x, top = y, r = right, b = bottom;
    if (handle.includes('w')) left = Math.max(0, Math.min(r - min, left + dx));
    if (handle.includes('e')) r = Math.min(bounds.width, Math.max(left + min, r + dx));
    if (handle.includes('n')) top = Math.max(0, Math.min(b - min, top + dy));
    if (handle.includes('s')) b = Math.min(bounds.height, Math.max(top + min, b + dy));
    return { x: left, y: top, width: r - left, height: b - top };
  }
  const horizontal = /[ew]/.test(handle), vertical = /[ns]/.test(handle);
  const fx = (width + (handle.includes('w') ? -dx : dx)) / width;
  const fy = (height + (handle.includes('n') ? -dy : dy)) / height;
  let factor = horizontal && vertical ? (Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy) : horizontal ? fx : fy;
  const maxWidth = horizontal ? (handle.includes('w') ? right : bounds.width - x) : 2 * Math.min(x + width / 2, bounds.width - x - width / 2);
  const maxHeight = vertical ? (handle.includes('n') ? bottom : bounds.height - y) : 2 * Math.min(y + height / 2, bounds.height - y - height / 2);
  const maxFactor = Math.min(maxWidth / width, maxHeight / height);
  factor = Math.min(maxFactor, Math.max(min / Math.min(width, height), factor));
  const w = width * factor, h = height * factor;
  return { x: horizontal ? (handle.includes('w') ? right - w : x) : x + (width - w) / 2,
    y: vertical ? (handle.includes('n') ? bottom - h : y) : y + (height - h) / 2, width: w, height: h };
}

export function scaleBox(original, factor, bounds) {
  const { x, y, width, height } = original;
  if (original.boxConstraints?.sizeLocked || !Number.isFinite(factor) || factor <= 0) return { x, y, width, height };
  const maxFactor = Math.min((bounds.width - x) / width, (bounds.height - y) / height);
  const fit = Math.min(maxFactor, Math.max(1 / Math.min(width, height), Math.min(factor, maxFactor)));
  return { x, y, width: width * fit, height: height * fit };
}

export function setBoxDimension(original, key, value, bounds) {
  if (original.boxConstraints?.aspectLocked) return scaleBox(original, value / original[key], bounds);
  const rect = { x: original.x, y: original.y, width: original.width, height: original.height };
  if (!original.boxConstraints?.sizeLocked && Number.isFinite(value) && value > 0) {
    rect[key] = Math.max(1, Math.min(value, bounds[key] - (key === 'width' ? rect.x : rect.y)));
  }
  return rect;
}
