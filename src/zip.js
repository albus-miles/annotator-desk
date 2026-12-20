const encoder = new TextEncoder();

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dateToDos(date) {
  const safeDate = date instanceof Date && !Number.isNaN(date.valueOf()) ? date : new Date();
  const year = Math.max(1980, safeDate.getFullYear());
  return {
    date: ((year - 1980) << 9) | ((safeDate.getMonth() + 1) << 5) | safeDate.getDate(),
    time:
      (safeDate.getHours() << 11) |
      (safeDate.getMinutes() << 5) |
      Math.floor(safeDate.getSeconds() / 2)
  };
}

function writeUint16(view, offset, value) {
  view.setUint16(offset, value, true);
}

function writeUint32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true);
}

async function toBytes(value) {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (value instanceof Blob) {
    return new Uint8Array(await value.arrayBuffer());
  }
  return encoder.encode(String(value));
}

export class ZipArchive {
  constructor() {
    this.entries = [];
  }

  async add(path, value, modifiedAt = new Date()) {
    const name = path.replaceAll("\\", "/").replace(/^\/+/, "");
    if (!name || name.includes("../")) {
      throw new Error(`Unsafe ZIP entry path: ${path}`);
    }
    const bytes = await toBytes(value);
    this.entries.push({
      nameBytes: encoder.encode(name),
      bytes,
      crc: crc32(bytes),
      modifiedAt
    });
  }

  build() {
    const localParts = [];
    const centralParts = [];
    let localOffset = 0;

    for (const entry of this.entries) {
      const dos = dateToDos(entry.modifiedAt);
      const localHeader = new Uint8Array(30);
      const localView = new DataView(localHeader.buffer);
      writeUint32(localView, 0, 0x04034b50);
      writeUint16(localView, 4, 20);
      writeUint16(localView, 6, 0x0800);
      writeUint16(localView, 8, 0);
      writeUint16(localView, 10, dos.time);
      writeUint16(localView, 12, dos.date);
      writeUint32(localView, 14, entry.crc);
      writeUint32(localView, 18, entry.bytes.length);
      writeUint32(localView, 22, entry.bytes.length);
      writeUint16(localView, 26, entry.nameBytes.length);
      writeUint16(localView, 28, 0);
      localParts.push(localHeader, entry.nameBytes, entry.bytes);

      const centralHeader = new Uint8Array(46);
      const centralView = new DataView(centralHeader.buffer);
      writeUint32(centralView, 0, 0x02014b50);
      writeUint16(centralView, 4, 20);
      writeUint16(centralView, 6, 20);
      writeUint16(centralView, 8, 0x0800);
      writeUint16(centralView, 10, 0);
      writeUint16(centralView, 12, dos.time);
      writeUint16(centralView, 14, dos.date);
      writeUint32(centralView, 16, entry.crc);
      writeUint32(centralView, 20, entry.bytes.length);
      writeUint32(centralView, 24, entry.bytes.length);
      writeUint16(centralView, 28, entry.nameBytes.length);
      writeUint16(centralView, 30, 0);
      writeUint16(centralView, 32, 0);
      writeUint16(centralView, 34, 0);
      writeUint16(centralView, 36, 0);
      writeUint32(centralView, 38, 0);
      writeUint32(centralView, 42, localOffset);
      centralParts.push(centralHeader, entry.nameBytes);

      localOffset += localHeader.length + entry.nameBytes.length + entry.bytes.length;
    }

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    writeUint32(endView, 0, 0x06054b50);
    writeUint16(endView, 4, 0);
    writeUint16(endView, 6, 0);
    writeUint16(endView, 8, this.entries.length);
    writeUint16(endView, 10, this.entries.length);
    writeUint32(endView, 12, centralSize);
    writeUint32(endView, 16, localOffset);
    writeUint16(endView, 20, 0);

    return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
  }
}
