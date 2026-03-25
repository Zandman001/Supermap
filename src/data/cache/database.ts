/**
 * SQLite database setup for VANTAGE.
 * Stores historical tracking data, settings, and cached layer data.
 * Uses better-sqlite3 for synchronous, fast access in the main process.
 */

import Database from 'better-sqlite3'
import { join } from 'path'
import { app } from 'electron'
import { mkdirSync, existsSync } from 'fs'

let db: Database.Database | null = null

/** Get the database file path */
function getDbPath(): string {
  const userDataPath = app.getPath('userData')
  const dbDir = join(userDataPath, 'data')
  if (!existsSync(dbDir)) {
    mkdirSync(dbDir, { recursive: true })
  }
  return join(dbDir, 'vantage.db')
}

/** Initialize the SQLite database and run migrations */
export function initDatabase(): Database.Database {
  if (db) return db

  const dbPath = getDbPath()
  console.log(`Database path: ${dbPath}`)

  db = new Database(dbPath)

  // Performance settings for WAL mode
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('cache_size = -64000') // 64MB cache
  db.pragma('foreign_keys = ON')
  db.pragma('temp_store = MEMORY')

  runMigrations(db)

  console.log('Database initialized')
  return db
}

/** Get the current database instance */
export function getDatabase(): Database.Database | null {
  return db
}

/** Close the database */
export function closeDatabase(): void {
  if (db) {
    db.close()
    db = null
    console.log('Database closed')
  }
}

// ── Schema Migrations ──

const MIGRATIONS = [
  {
    version: 1,
    description: 'Initial schema - entity history, settings, layer cache',
    sql: `
      -- Schema version tracking
      CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Historical entity positions for Time Machine playback
      CREATE TABLE IF NOT EXISTS entity_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_id TEXT NOT NULL,
        layer_id TEXT NOT NULL,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        alt REAL,
        speed REAL,
        heading REAL,
        vertical_rate REAL,
        label TEXT NOT NULL,
        sublabel TEXT,
        metadata TEXT, -- JSON blob
        timestamp INTEGER NOT NULL, -- Unix ms
        recorded_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
      );

      CREATE INDEX IF NOT EXISTS idx_entity_history_entity
        ON entity_history(entity_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_entity_history_layer
        ON entity_history(layer_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_entity_history_time
        ON entity_history(timestamp);

      -- User settings (key-value store)
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL, -- JSON
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Bookmarked locations
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        alt REAL NOT NULL DEFAULT 1000000,
        heading REAL NOT NULL DEFAULT 0,
        pitch REAL NOT NULL DEFAULT -60,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Alert rules
      CREATE TABLE IF NOT EXISTS alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        layer_id TEXT NOT NULL,
        condition TEXT NOT NULL, -- JSON rule definition
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `
  }
]

function runMigrations(database: Database.Database): void {
  // Ensure version table exists
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)

  const currentVersion = database.prepare(
    'SELECT MAX(version) as version FROM schema_version'
  ).get() as { version: number | null }

  const version = currentVersion?.version ?? 0

  for (const migration of MIGRATIONS) {
    if (migration.version > version) {
      console.log(`Running migration v${migration.version}: ${migration.description}`)
      database.exec(migration.sql)
      database.prepare('INSERT INTO schema_version (version) VALUES (?)').run(migration.version)
    }
  }
}
