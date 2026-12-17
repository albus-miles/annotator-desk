const fs = require('node:fs/promises');
const path = require('node:path');
const extensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function parseOpenCommand(argv) {
  if (argv.filter(value => value === '--replace-current').length > 1) throw new Error('Use --replace-current only once.');
  const start = argv.indexOf('--open');
  if (start < 0) {
    if (argv.includes('--replace-current')) throw new Error('--replace-current requires --open and local images.');
    return null;
  }
  const paths = []; let receipt = null, replaceCurrent = argv.slice(0, start).includes('--replace-current');
  for (let index = start + 1; index < argv.length; index++) {
    const value = argv[index];
    if (value === '--replace-current') {
      if (replaceCurrent) throw new Error('Use --replace-current only once.');
      replaceCurrent = true;
    } else if (value === '--receipt') {
      if (receipt || !argv[index + 1]) throw new Error('Use --receipt once with an absolute JSON file path.');
      receipt = argv[++index];
      if (!path.isAbsolute(receipt) || path.extname(receipt).toLowerCase() !== '.json') throw new Error('The receipt must be an absolute JSON file path.');
    } else {
      if (typeof value !== 'string' || value.startsWith('--') || !path.isAbsolute(value)) throw new Error('Use absolute local image or folder paths after --open.');
      paths.push(value);
    }
  }
  if (!paths.length || paths.length > 100) throw new Error('Choose 1–100 image or folder paths.');
  return { paths, receipt, ...(replaceCurrent ? { replaceCurrent: true } : {}) };
}

async function collectImages(paths) {
  const files = [], seen = new Set(); let bytes = 0;
  async function add(file) {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Not a regular image file: ${path.basename(file)}`);
    if (!extensions.has(path.extname(file).toLowerCase())) throw new Error(`Unsupported image: ${path.basename(file)}`);
    const resolved = await fs.realpath(file), key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) return;
    if (!stat.size || stat.size > 64 * 1024 * 1024) throw new Error('Each image must be nonempty and smaller than 64 MB.');
    bytes += stat.size;
    if (files.length >= 100 || bytes > 256 * 1024 * 1024) throw new Error('Open at most 100 images and 256 MB per request.');
    seen.add(key);files.push(resolved);
  }
  for (const input of paths) {
    const stat = await fs.lstat(input);
    if (stat.isSymbolicLink()) throw new Error('Choose an image or folder directly, rather than a symbolic link.');
    if (stat.isDirectory()) {
      const entries = (await fs.readdir(input, { withFileTypes: true }))
        .filter(entry => entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase()))
        .sort((a,b) => natural.compare(a.name,b.name) || a.name.localeCompare(b.name));
      for (const entry of entries) await add(path.join(input, entry.name));
    } else await add(input);
  }
  if (!files.length) throw new Error('No supported images were found in that folder.');
  return files;
}

async function writeReceipt(filename, result) {
  if (!filename) return;
  await fs.writeFile(filename, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
}
module.exports = { parseOpenCommand, collectImages, writeReceipt };
