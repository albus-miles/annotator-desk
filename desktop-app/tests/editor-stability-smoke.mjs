// Exercise the same layout/focus contract against the real native adapter.
process.argv.push('--desktop');
await import('../../tests/editor-stability-smoke.mjs');
