import fs from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";

export class JsonPersistence {
  constructor(filename) {
    this.filename = filename;
    this.kind = "json";
  }

  async load() {
    try {
      return JSON.parse(await fs.readFile(this.filename, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  async save(state) {
    await fs.mkdir(path.dirname(this.filename), { recursive: true });
    const temporary = `${this.filename}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(state));
    await fs.rename(temporary, this.filename);
  }

  async close() {}
}

export class PostgresPersistence {
  constructor(connectionString, legacyStatePath) {
    this.pool = new Pool({ connectionString });
    this.legacyStatePath = legacyStatePath;
    this.kind = "postgresql";
  }

  async load() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS twiggy_app_state (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const result = await this.pool.query(
      "SELECT payload FROM twiggy_app_state WHERE id = 1"
    );
    if (result.rows[0]) return result.rows[0].payload;
    try {
      const legacyState = JSON.parse(await fs.readFile(this.legacyStatePath, "utf8"));
      await this.save(legacyState);
      return legacyState;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  async save(state) {
    await this.pool.query(
      `INSERT INTO twiggy_app_state (id, payload, updated_at)
       VALUES (1, $1::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE
       SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
      [JSON.stringify(state)]
    );
  }

  async close() {
    await this.pool.end();
  }
}

export function createPersistence() {
  const connectionString = process.env.DATABASE_URL;
  const statePath = path.resolve(process.env.STATE_PATH || "data/runtime.json");
  if (connectionString) return new PostgresPersistence(connectionString, statePath);
  return new JsonPersistence(statePath);
}
