'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

function loadEnv(envPath = ENV_PATH) {
  if (!fs.existsSync(envPath)) return false;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
  return true;
}

function requireEnv(keys) {
  const missing = keys.filter((k) => !String(process.env[k] || '').trim());
  if (missing.length) {
    console.error('\n[Game Atlas] Missing required environment variable(s):');
    for (const k of missing) console.error(`  - ${k}`);
    console.error('\nFix: Copy .env.example to .env, paste your keys there, and run again.\n');
    process.exit(1);
  }
}

function maskKey(val) {
  const s = String(val || '').trim();
  if (!s) return '(not set)';
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}...${s.slice(-3)} (${s.length} chars)`;
}

module.exports = { ROOT_DIR, ENV_PATH, loadEnv, requireEnv, maskKey };
