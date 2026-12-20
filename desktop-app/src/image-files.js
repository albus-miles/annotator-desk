import { createId } from './db.js';

// Decode one file at a time. PNGs already match our export format and do not
// need another full-size canvas or an encode/decode round trip.
async function readImage(file) {
  if (!file.size || file.size > 128 * 1024 * 1024) throw new Error('Choose an image up to 128 MiB.');
  const bitmap = await createImageBitmap(file);
  const {width,height} = bitmap;
  try {
    if (!width || !height || width*height > 100_000_000) throw new Error('This image is too large.');
    const signature = new Uint8Array(await file.slice(0,8).arrayBuffer());
    let blob;
    if ([137,80,78,71,13,10,26,10].every((byte,index)=>signature[index]===byte)) {
      blob = new Blob([await file.arrayBuffer()], {type:'image/png'});
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(bitmap,0,0);
      blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      canvas.width = canvas.height = 1;
      if (!blob) throw new Error('Could not convert this image to PNG.');
    }
    return {id:createId('screen'),originalBlob:blob,baseBlob:blob,width,height,
      pageTitle:file.name||'Pasted screenshot',url:'',capturedAt:new Date().toISOString(),
      devicePixelRatio:1,viewport:{width,height}};
  } finally { bitmap.close(); }
}

export async function readScreenshots(files, onFailure) {
  const images = [];
  for (const file of files) {
    try { images.push(await readImage(file)); }
    catch (cause) {
      const error = new Error('Could not read ' + (file.name || 'image') + '. Choose a valid PNG, JPEG, WebP or BMP file.',{cause});
      if (!onFailure) throw error;
      onFailure(error);
    }
  }
  if (!files.length) throw new Error('Choose one or more images.');
  return images;
}
