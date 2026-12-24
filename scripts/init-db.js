'use strict';

const { openDb, DEFAULT_DB_PATH } = require('../src/db');

const db = openDb(DEFAULT_DB_PATH);
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
db.close();

console.log(`[Game Atlas] Database ready: ${DEFAULT_DB_PATH}`);
console.log(`[Game Atlas] Tables (${tables.length}): ${tables.map((t) => t.name).join(', ')}`);
