/**
 * SettingsStore - Persistent key-value settings backed by SQLite.
 */

import type Database from 'better-sqlite3'

export class SettingsStore {
  private db: Database.Database
  private cache = new Map<string, unknown>()

  constructor(db: Database.Database) {
    this.db = db
    this.loadAll()
  }

  /** Get a setting value */
  get<T = unknown>(key: string): T | undefined
  get<T = unknown>(key: string, defaultValue: T): T
  get<T = unknown>(key: string, defaultValue?: T): T | undefined {
    const value = this.cache.get(key)
    return (value !== undefined ? value : defaultValue) as T | undefined
  }

  /** Set a setting value */
  set(key: string, value: unknown): void {
    this.cache.set(key, value)
    this.db.prepare(`
      INSERT OR REPLACE INTO settings (key, value, updated_at)
      VALUES (?, ?, datetime('now'))
    `).run(key, JSON.stringify(value))
  }

  /** Delete a setting */
  delete(key: string): void {
    this.cache.delete(key)
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
  }

  /** Get all settings as a plain object */
  getAll(): Record<string, unknown> {
    return Object.fromEntries(this.cache)
  }

  /** Load all settings into cache */
  private loadAll(): void {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as {
      key: string
      value: string
    }[]
    for (const row of rows) {
      try {
        this.cache.set(row.key, JSON.parse(row.value))
      } catch {
        this.cache.set(row.key, row.value)
      }
    }
  }
}
