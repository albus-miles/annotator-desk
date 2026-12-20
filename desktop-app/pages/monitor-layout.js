// Preserve actual monitor positions, including negative coordinates and vertical stacks.
export function layoutMonitors(displays, width, height, padding = 14) {
  if (!displays.length) return [];
  const left = Math.min(...displays.map(item => item.bounds.x));
  const top = Math.min(...displays.map(item => item.bounds.y));
  const right = Math.max(...displays.map(item => item.bounds.x + item.bounds.width));
  const bottom = Math.max(...displays.map(item => item.bounds.y + item.bounds.height));
  const scale = Math.min((width - padding * 2) / (right - left), (height - padding * 2) / (bottom - top));
  const offsetX = (width - (right - left) * scale) / 2;
  const offsetY = (height - (bottom - top) * scale) / 2;
  return displays.map(item => ({ ...item,
    x: offsetX + (item.bounds.x - left) * scale + 2,
    y: offsetY + (item.bounds.y - top) * scale + 2,
    tileWidth: Math.max(8, item.bounds.width * scale - 4),
    tileHeight: Math.max(8, item.bounds.height * scale - 4)
  }));
}
