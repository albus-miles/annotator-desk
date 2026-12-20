const fs = require('node:fs/promises');
const { watch } = require('node:fs');
const path = require('node:path');
const extensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const MAX_BYTES = 256 * 1024 * 1024;

class ScreenshotFolder {
  constructor(settingsFile, nativeImage, notify) {
    this.settingsFile = settingsFile;
    this.nativeImage = nativeImage;
    this.notify = notify;
    this.settings = { folder: '', saveCaptures: true };
    this.cache = new Map();
  }
  async initialize() {
    try {
      const value = JSON.parse(await fs.readFile(this.settingsFile, 'utf8'));
      if (typeof value.folder === 'string' && (!value.folder || path.isAbsolute(value.folder))) this.settings = { folder: value.folder, saveCaptures: value.saveCaptures !== false };
    } catch (error) { if (error.code !== 'ENOENT') this.loadError = 'Could not read screenshot settings. Choose your folder again in Settings.'; }
    this.watchFolder();
  }
  async save(value) {
    if (!value || typeof value.folder !== 'string' || typeof value.saveCaptures !== 'boolean') throw new Error('Invalid screenshot settings.');
    let folder = value.folder.trim().replace(/^"(.*)"$/, '$1').replace(/%([^%]+)%/g, (match, key) => process.env[key] || match);
    if (folder) {
      if (!path.isAbsolute(folder)) throw new Error('Enter a full folder path, such as an absolute directory.');
      folder = await fs.realpath(folder).catch(() => { throw new Error('That folder is unavailable. Check the path and access permissions.'); });
      if (!(await fs.stat(folder)).isDirectory()) throw new Error('Choose a folder, not a file.');
      await fs.readdir(folder).catch(() => { throw new Error('This folder cannot be read. Check its access permissions.'); });
    }
    const next = { folder, saveCaptures: value.saveCaptures };
    await fs.mkdir(path.dirname(this.settingsFile), { recursive: true });
    const temporary = `${this.settingsFile}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`);
    await fs.rename(temporary, this.settingsFile);
    this.settings = next; this.loadError = ''; this.cache.clear(); this.watchFolder(); this.notify();
    return this.settings;
  }
  watchFolder() {
    this.watcher?.close(); this.watcher = null;
    clearTimeout(this.debounce);
    if (!this.settings.folder) return;
    try {
      this.watcher = watch(this.settings.folder, () => {
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => this.notify(), 250);
        this.debounce.unref();
      });
      this.watcher.on('error', () => { this.watcher?.close(); this.watcher = null; this.notify(); });
      this.watcher.unref();
    } catch { /* A scan reports unavailable folders; the next scan retries the watcher. */ }
  }
  async readImage(folder, name) {
    if (typeof name !== 'string' || name !== path.basename(name) || !extensions.has(path.extname(name).toLowerCase())) throw new Error('Invalid screenshot filename.');
    const file = path.join(folder, name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_BYTES) throw new Error('This image is unavailable or exceeds 256 MB.');
    const bytes = await fs.readFile(file);
    const image = this.nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) throw new Error('This image is not ready or cannot be opened.');
    return { image, stat };
  }
  async list() {
    const folder = this.settings.folder;
    if (!folder) return { folder: '', images: [], error: this.loadError || '' };
    try {
      const entries = await fs.readdir(folder, { withFileTypes: true });
      if (!this.watcher) this.watchFolder();
      const candidates = [];
      const names = entries.filter(item => item.isFile() && extensions.has(path.extname(item.name).toLowerCase())).map(item => item.name);
      // Bounded stat concurrency for large and network folders.
      for (let start = 0; start < names.length; start += 24) await Promise.all(names.slice(start, start + 24).map(async name => {
        try { const stat = await fs.stat(path.join(folder, name)); if (stat.size > 0 && stat.size <= MAX_BYTES) candidates.push({ name, stat }); } catch { /* File was removed while scanning. */ }
      }));
      candidates.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || a.name.localeCompare(b.name));
      const images = [];
      for (const candidate of candidates) {
        try {
          const { name, stat } = candidate;
          const key = `${folder}|${name}|${stat.mtimeMs}|${stat.ctimeMs}|${stat.size}`;
          let thumbnail = this.cache.get(key);
          if (!thumbnail) {
            const { image } = await this.readImage(folder, name);
            const size = image.getSize(); const scale = Math.min(300 / size.width, 170 / size.height, 1);
            thumbnail = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) }).toDataURL();
            this.cache.set(key, thumbnail);
          }
          images.push({ name, modifiedAt: stat.mtime.toISOString(), revision:stat.ctimeMs, thumbnail });
          if (images.length === 5) break;
        } catch { /* Skip corrupt images and files still being written; retry next refresh. */ }
      }
      if (this.cache.size > 20) this.cache.clear();
      return { folder, images, error: '' };
    } catch {
      this.watcher?.close(); this.watcher = null;
      return { folder, images: [], error: 'Screenshots folder unavailable. Reconnect the drive or choose another folder in Settings.' };
    }
  }
  async open(name) {
    if (!this.settings.folder) throw new Error('Choose a screenshots folder first.');
    const { image, stat } = await this.readImage(this.settings.folder, name).catch(() => { throw new Error('This screenshot is no longer available or cannot be opened. The folder view will refresh automatically.'); });
    return { dataUrl: image.toDataURL(), pageTitle: name, viewport: image.getSize(), devicePixelRatio: 1, capturedAt: stat.mtime.toISOString() };
  }
  async saveCapture(png) {
    if (!this.settings.folder || !this.settings.saveCaptures) return null;
    const name = `Screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}-${require('node:crypto').randomUUID().slice(0, 6)}.png`;
    await fs.writeFile(path.join(this.settings.folder, name), png, { flag: 'wx' });
    this.notify();
    return name;
  }
  close() { this.watcher?.close(); clearTimeout(this.debounce); }
}
module.exports = { ScreenshotFolder };
