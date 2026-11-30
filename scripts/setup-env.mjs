#!/usr/bin/env node
// Creates .env from .env.example with a freshly generated vendor API key, so the BFF and the
// mock share a secret without anyone committing or copy-pasting one. Never overwrites .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envPath = `${root}.env`;

if (existsSync(envPath)) {
  process.exit(0);
}

const key = randomBytes(24).toString('base64url');
const template = readFileSync(`${root}.env.example`, 'utf8');
writeFileSync(envPath, template.replaceAll('replace-with-a-long-random-value', key), {
  mode: 0o600,
});
console.log('Created .env with a new random vendor API key.');
