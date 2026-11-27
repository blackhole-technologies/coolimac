// Builds one page into dist/, the way a site generator would.
import { mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', `<!doctype html><title>Built page</title><body style="font-family:-apple-system,sans-serif;margin:3rem"><h1>Built page example</h1><p>This page did not exist until the build ran, sealed, at ${new Date().toISOString()}.</p></body>`);
console.log('built dist/index.html');
