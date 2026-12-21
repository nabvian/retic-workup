// Minimal Cloudflare D1 stand-in over node:sqlite (Node >= 22), same SQL and schema files.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
export function makeDb(...sqlFiles) {
  const db = new DatabaseSync(':memory:');
  for (const f of sqlFiles) db.exec(fs.readFileSync(f, 'utf8'));
  class Stmt {
    constructor(sql, params = []) { this.sql = sql; this.params = params; }
    bind(...p) { return new Stmt(this.sql, p); }
    async first() { return db.prepare(this.sql).get(...this.params) ?? null; }
    async all() { return { results: db.prepare(this.sql).all(...this.params) }; }
    async run() { const i = db.prepare(this.sql).run(...this.params); return { meta: { changes: Number(i.changes) } }; }
  }
  return { raw: db, D1: { prepare: sql => new Stmt(sql) } };
}
