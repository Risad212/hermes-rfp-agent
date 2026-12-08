// Minimal in-memory D1 shim over node:sqlite so Worker code can be tested without Cloudflare.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, "../../migrations");

export function createD1({ migrate = true } = {}) {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  const prepare = (sql) => {
    let params = [];
    const stmt = {
      bind(...p) { params = p; return stmt; },
      async run() {
        const r = raw.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes) } };
      },
      async first() { return raw.prepare(sql).get(...params) ?? null; },
      async all() { return { results: raw.prepare(sql).all(...params) }; },
    };
    return stmt;
  };
  const db = {
    raw,
    prepare,
    exec: (sql) => raw.exec(sql),
    async batch(statements) {
      raw.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        raw.exec("COMMIT");
        return out;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  };
  if (migrate) {
    for (const f of readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith(".sql")).sort()) {
      raw.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
    }
  }
  return db;
}
