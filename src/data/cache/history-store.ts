/**
 * HistoryStore - Records and queries historical entity positions.
 * Used by the Time Machine feature for playback of past data.
 */

import type Database from 'better-sqlite3'
import type { TrackingEntity, EntityType } from '../core/types'

/** Map layerId to entity type (avoids needing to store type in DB) */
const LAYER_ENTITY_TYPE: Record<string, EntityType> = {
  flights: 'aircraft',
  military: 'aircraft',
  satellites: 'satellite',
  earthquakes: 'earthquake',
  ships: 'ship',
  wildfires: 'wildfire',
  'air-quality': 'air-quality',
  lightning: 'lightning',
  weather: 'weather-station',
  iss: 'satellite',
  webcams: 'camera',
  mapillary: 'camera'
}

export class HistoryStore {
  private db: Database.Database
  private insertStmt: Database.Statement
  private batchInsertTx: Database.Transaction<(entities: TrackingEntity[]) => void>
  private latestPerEntityStmt: Database.Statement
  private entityTrailStmt: Database.Statement
  private timeRangeStmt: Database.Statement
  private globalTimeRangeStmt: Database.Statement

  constructor(db: Database.Database) {
    this.db = db

    this.insertStmt = db.prepare(`
      INSERT INTO entity_history
        (entity_id, layer_id, lat, lon, alt, speed, heading, vertical_rate, label, sublabel, metadata, timestamp)
      VALUES
        (@entityId, @layerId, @lat, @lon, @alt, @speed, @heading, @verticalRate, @label, @sublabel, @metadata, @timestamp)
    `)

    // Batch insert in a single transaction for performance
    this.batchInsertTx = db.transaction((entities: TrackingEntity[]) => {
      for (const e of entities) {
        this.insertStmt.run({
          entityId: e.id,
          layerId: e.layerId,
          lat: e.position.lat,
          lon: e.position.lon,
          alt: e.position.alt ?? null,
          speed: e.velocity?.speed ?? null,
          heading: e.velocity?.heading ?? null,
          verticalRate: e.velocity?.verticalRate ?? null,
          label: e.label,
          sublabel: e.sublabel ?? null,
          metadata: JSON.stringify(e.metadata),
          timestamp: e.timestamp
        })
      }
    })

    // Pre-compile frequently used queries
    this.latestPerEntityStmt = db.prepare(`
      SELECT h.* FROM entity_history h
      INNER JOIN (
        SELECT entity_id, MAX(timestamp) as max_ts
        FROM entity_history
        WHERE layer_id = ? AND timestamp <= ?
        GROUP BY entity_id
      ) latest ON h.entity_id = latest.entity_id AND h.timestamp = latest.max_ts
      WHERE h.layer_id = ?
    `)

    this.entityTrailStmt = db.prepare(`
      SELECT * FROM entity_history
      WHERE entity_id = ? AND timestamp >= ? AND timestamp <= ?
      ORDER BY timestamp ASC
      LIMIT ?
    `)

    this.timeRangeStmt = db.prepare(`
      SELECT MIN(timestamp) as start_time, MAX(timestamp) as end_time
      FROM entity_history
      WHERE layer_id = ?
    `)

    this.globalTimeRangeStmt = db.prepare(`
      SELECT MIN(timestamp) as start_time, MAX(timestamp) as end_time
      FROM entity_history
    `)
  }

  /** Record a batch of entities to history */
  record(entities: TrackingEntity[]): void {
    if (entities.length === 0) return
    this.batchInsertTx(entities)
  }

  /** Query entities for a specific time range */
  queryTimeRange(
    layerId: string,
    startTime: number,
    endTime: number,
    limit = 10000
  ): TrackingEntity[] {
    const rows = this.db.prepare(`
      SELECT * FROM entity_history
      WHERE layer_id = ? AND timestamp >= ? AND timestamp <= ?
      ORDER BY timestamp ASC
      LIMIT ?
    `).all(layerId, startTime, endTime, limit) as HistoryRow[]

    return rows.map(rowToEntity)
  }

  /** Get the most recent position for each entity in a layer before a given time */
  queryLatestPerEntity(layerId: string, beforeTime: number): TrackingEntity[] {
    const rows = this.latestPerEntityStmt.all(layerId, beforeTime, layerId) as HistoryRow[]
    return rows.map(rowToEntity)
  }

  /** Get the trail (path history) for a specific entity */
  queryEntityTrail(
    entityId: string,
    startTime: number,
    endTime: number,
    maxPoints = 500
  ): TrackingEntity[] {
    const rows = this.entityTrailStmt.all(entityId, startTime, endTime, maxPoints) as HistoryRow[]
    return rows.map(rowToEntity)
  }

  /** Get available time range for a layer */
  getTimeRange(layerId: string): { start: number; end: number } | null {
    const row = this.timeRangeStmt.get(layerId) as { start_time: number | null; end_time: number | null } | undefined

    if (!row || row.start_time === null || row.end_time === null) return null
    return { start: row.start_time, end: row.end_time }
  }

  /** Get available time range across ALL layers */
  getGlobalTimeRange(): { start: number; end: number } | null {
    const row = this.globalTimeRangeStmt.get() as { start_time: number | null; end_time: number | null } | undefined

    if (!row || row.start_time === null || row.end_time === null) return null
    return { start: row.start_time, end: row.end_time }
  }

  /** Get distinct layer IDs that have history data in a time range */
  getLayersInRange(startTime: number, endTime: number): string[] {
    const rows = this.db.prepare(`
      SELECT DISTINCT layer_id FROM entity_history
      WHERE timestamp >= ? AND timestamp <= ?
    `).all(startTime, endTime) as { layer_id: string }[]
    return rows.map(r => r.layer_id)
  }

  /** Prune old history data (keep last N days) */
  prune(keepDays = 7): number {
    const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000
    const result = this.db.prepare(
      'DELETE FROM entity_history WHERE timestamp < ?'
    ).run(cutoff)
    return result.changes
  }

  /** Get total row count */
  count(): number {
    const row = this.db.prepare(
      'SELECT COUNT(*) as count FROM entity_history'
    ).get() as { count: number }
    return row.count
  }
}

// ── Internal Helpers ──

interface HistoryRow {
  id: number
  entity_id: string
  layer_id: string
  lat: number
  lon: number
  alt: number | null
  speed: number | null
  heading: number | null
  vertical_rate: number | null
  label: string
  sublabel: string | null
  metadata: string | null
  timestamp: number
  recorded_at: number
}

function rowToEntity(row: HistoryRow): TrackingEntity {
  return {
    id: row.entity_id,
    layerId: row.layer_id,
    type: LAYER_ENTITY_TYPE[row.layer_id] ?? 'generic',
    position: {
      lat: row.lat,
      lon: row.lon,
      alt: row.alt ?? undefined
    },
    velocity: (row.speed !== null || row.heading !== null)
      ? {
          speed: row.speed ?? undefined,
          heading: row.heading ?? undefined,
          verticalRate: row.vertical_rate ?? undefined
        }
      : undefined,
    label: row.label,
    sublabel: row.sublabel ?? undefined,
    timestamp: row.timestamp,
    metadata: row.metadata ? JSON.parse(row.metadata) : {}
  }
}
