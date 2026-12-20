import { readdir, readFile, access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname, relative } from 'node:path';
for (const directory of ['desktop', 'pages', 'src', 'scripts', 'tests']) {
  for (const file of await readdir(directory)) {
    if (/\.(cjs|mjs|js)$/.test(file)) execFileSync(process.execPath, ['--check', join(directory, file)]);
  }
}
for (const directory of ['pages', 'src']) {
  for (const name of await readdir(directory)) {
    if (!/\.(js|html)$/.test(name)) continue;
    const file = join(directory, name), source = await readFile(file, 'utf8');
    if (/\bchrome\s*\.|navigator\.clipboard/.test(source)) throw new Error(`Browser-only API remains in ${file}`);
    const dependencies = name.endsWith('.html')
      ? [...source.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/g)].map(match => match[1])
      : [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.[^"']+)["']/g)].map(match => match[1]);
    for (const dependency of dependencies) {
      const target = resolve(dirname(file), dependency);
      if (relative(resolve('.'), target).startsWith('..')) throw new Error(`External runtime dependency in ${file}`);
      await access(target);
    }
    if (name.endsWith('.html') && !source.includes('Content-Security-Policy')) throw new Error(`Missing CSP in ${file}`);
  }
}
console.log('PASS JavaScript syntax, local runtime assets, CSP and desktop API migration');
