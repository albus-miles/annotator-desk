// An editor often switches between the same two screenshots. Limit decoded
// copies by pixel count as well as count. Blobs still own the source pixels.
export function createImageSource(canvas, visible, onChange) {
  const ctx = canvas.getContext("2d");
  const bitmaps = new Map();
  const maxPixels = 12 * 1024 * 1024;
  let pixels = 0, current = null;

  function evict(blob) {
    const bitmap = bitmaps.get(blob);
    pixels -= bitmap.width * bitmap.height;
    bitmap.close();
    bitmaps.delete(blob);
  }

  function clear() {
    for (const blob of bitmaps.keys()) evict(blob);
    current = null;
  }

  // Use a bitmap synchronously, then release any over-budget decode.
  async function use(blob, operation) {
    if (current === blob && blob) return operation(canvas);
    const bitmap = bitmaps.get(blob) || await createImageBitmap(blob);
    if (bitmaps.has(blob)) bitmaps.delete(blob);
    else pixels += bitmap.width * bitmap.height;
    bitmaps.set(blob, bitmap);
    try { return operation(bitmap); }
    finally { while (pixels > maxPixels || bitmaps.size > 4) evict(bitmaps.keys().next().value); }
  }

  function draw(blob) {
    return use(blob, bitmap => {
      if (bitmap === canvas) return;
      const {width,height} = bitmap;
      current = null;
      if (canvas.width !== width || visible.width !== width) canvas.width = visible.width = width;
      if (canvas.height !== height || visible.height !== height) canvas.height = visible.height = height;
      ctx.clearRect(0,0,width,height);
      ctx.drawImage(bitmap,0,0);
      current = blob;
      onChange();
    });
  }

  return { draw, clear, use };
}
