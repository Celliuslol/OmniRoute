/**
 * PekpikFree LLM — Key pool persistence module.
 *
 * CRUD for the `pekpik_keys` SQLite table.
 * Used by PekpikKeyPool (in-memory cache) and PekpikKeyScraper (background worker).
 */

import { getDbInstance, rowToCamel } from "./core.ts";

export interface PekpikKeyRow {
  id: number;
  apiKey: string;
  model: string;
  status: "active" | "disabled" | "rate_limited" | "expired";
  budget: number;
  rateLimit: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  failureCount: number;
  lastError: string | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  heuristicRemainingBudget: number;
  createdAt: string;
  updatedAt: string;
}

export interface PekpikKeyMetrics {
  totalKeys: number;
  activeKeys: number;
  disabledKeys: number;
  rateLimitedKeys: number;
  expiredKeys: number;
  modelsCount: number;
  keysPerModel: Record<string, number>;
}

/** Return all pekpik keys. */
export function getAllPekpikKeys(): PekpikKeyRow[] {
  const db = getDbInstance();
  const rows = db.prepare("SELECT * FROM pekpik_keys ORDER BY model, expires_at ASC").all() as any[];
  return rows.map((r: any) => rowToCamel<PekpikKeyRow>(r));
}

/** Return active keys only. */
export function getActivePekpikKeys(): PekpikKeyRow[] {
  const db = getDbInstance();
  const rows = db.prepare("SELECT * FROM pekpik_keys WHERE status = 'active' ORDER BY last_used_at ASC").all() as any[];
  return rows.map((r: any) => rowToCamel<PekpikKeyRow>(r));
}

/** Return active keys for a specific model. */
export function getPekpikKeysForModel(model: string): PekpikKeyRow[] {
  const db = getDbInstance();
  const rows = db.prepare(
    "SELECT * FROM pekpik_keys WHERE model = ? AND status = 'active' ORDER BY last_used_at ASC"
  ).all(model) as any[];
  return rows.map((r: any) => rowToCamel<PekpikKeyRow>(r));
}

/** Insert or update a key entry. */
export function upsertPekpikKey(entry: {
  apiKey: string;
  model: string;
  status?: string;
  budget?: number;
  rateLimit?: number;
  expiresAt?: string | null;
}): void {
  const db = getDbInstance();
  const existing = db.prepare("SELECT id FROM pekpik_keys WHERE api_key = ?").get(entry.apiKey) as any;

  if (existing) {
    db.prepare(`
      UPDATE pekpik_keys
      SET model = ?, status = ?, budget = ?, rate_limit = ?,
          expires_at = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      entry.model,
      entry.status ?? "active",
      entry.budget ?? 0,
      entry.rateLimit ?? 20,
      entry.expiresAt ?? null,
      existing.id
    );
  } else {
    db.prepare(`
      INSERT INTO pekpik_keys (api_key, model, status, budget, rate_limit, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      entry.apiKey,
      entry.model,
      entry.status ?? "active",
      entry.budget ?? 0,
      entry.rateLimit ?? 20,
      entry.expiresAt ?? null
    );
  }
}

/** Update key status (and optional last error). */
export function updatePekpikKeyStatus(
  id: number,
  status: "active" | "disabled" | "rate_limited" | "expired",
  lastError?: string | null
): void {
  const db = getDbInstance();
  db.prepare(`
    UPDATE pekpik_keys
    SET status = ?, last_error = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(status, lastError ?? null, id);
}

/** Update key usage stats after a request. */
export function updatePekpikKeyUsage(id: number, success: boolean): void {
  const db = getDbInstance();
  if (success) {
    db.prepare(`
      UPDATE pekpik_keys
      SET last_used_at = datetime('now'),
          last_success_at = datetime('now'),
          failure_count = 0,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(id);
  } else {
    db.prepare(`
      UPDATE pekpik_keys
      SET last_used_at = datetime('now'),
          failure_count = failure_count + 1,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(id);
  }
}

/** Update key as checked (scraper validation). */
export function updatePekpikKeyChecked(id: number): void {
  const db = getDbInstance();
  db.prepare("UPDATE pekpik_keys SET last_checked_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(id);
}

/** Delete expired keys (expires_at < now). */
export function deleteExpiredPekpikKeys(): number {
  const db = getDbInstance();
  const result = db.prepare("DELETE FROM pekpik_keys WHERE expires_at IS NOT NULL AND expires_at < datetime('now')").run();
  return result.changes;
}

/** Delete all pekpik keys. */
export function deleteAllPekpikKeys(): void {
  const db = getDbInstance();
  db.prepare("DELETE FROM pekpik_keys").run();
}

/** Get aggregate key pool metrics. */
export function getPekpikKeyMetrics(): PekpikKeyMetrics {
  const db = getDbInstance();

  const total = (db.prepare("SELECT COUNT(*) as c FROM pekpik_keys").get() as any).c;
  const active = (db.prepare("SELECT COUNT(*) as c FROM pekpik_keys WHERE status = 'active'").get() as any).c;
  const disabled = (db.prepare("SELECT COUNT(*) as c FROM pekpik_keys WHERE status = 'disabled'").get() as any).c;
  const rateLimited = (db.prepare("SELECT COUNT(*) as c FROM pekpik_keys WHERE status = 'rate_limited'").get() as any).c;
  const expired = (db.prepare("SELECT COUNT(*) as c FROM pekpik_keys WHERE status = 'expired'").get() as any).c;

  const models = db.prepare(
    "SELECT model, COUNT(*) as count FROM pekpik_keys WHERE status = 'active' GROUP BY model"
  ).all() as any[];

  const keysPerModel: Record<string, number> = {};
  for (const m of models) {
    keysPerModel[m.model] = m.count;
  }

  return {
    totalKeys: total,
    activeKeys: active,
    disabledKeys: disabled,
    rateLimitedKeys: rateLimited,
    expiredKeys: expired,
    modelsCount: models.length,
    keysPerModel,
  };
}