/**
 * PekpikFree LLM — In-memory key pool with model-aware routing.
 *
 * Holds all scraped keys in memory, provides round-robin selection
 * per model, and handles key status tracking.
 *
 * Hydrates from SQLite on boot. Updated in-place by PekpikKeyScraper.
 */

import { PekpikKeyRow, getAllPekpikKeys, updatePekpikKeyStatus, updatePekpikKeyUsage } from "../db/pekpikKeys.ts";

export interface PekpikKeyEntry extends PekpikKeyRow {
  cooldownUntil: number | null; // timestamp ms when rate_limited cooldown ends
}

export interface PoolMetrics {
  totalKeys: number;
  activeKeys: number;
  disabledKeys: number;
  rateLimitedKeys: number;
  expiredKeys: number;
  modelsWithKeys: number;
  keysPerModel: Record<string, number>;
}

export class PekpikKeyPool {
  private static instance: PekpikKeyPool;

  /** model → sorted list of keys */
  private poolByModel: Map<string, PekpikKeyEntry[]> = new Map();

  /** apiKey → entry for fast lookups */
  private keyByApiKey: Map<string, PekpikKeyEntry> = new Map();

  /** model → round-robin index */
  private rrIndex: Map<string, number> = new Map();

  private hydrated = false;

  private constructor() {}

  static getInstance(): PekpikKeyPool {
    if (!PekpikKeyPool.instance) {
      PekpikKeyPool.instance = new PekpikKeyPool();
    }
    return PekpikKeyPool.instance;
  }

  /** Load keys from SQLite into memory. Call once at startup. */
  async hydrate(): Promise<void> {
    const rows = getAllPekpikKeys();
    this.poolByModel.clear();
    this.keyByApiKey.clear();
    this.rrIndex.clear();

    for (const row of rows) {
      const entry: PekpikKeyEntry = { ...row, cooldownUntil: null };
      this.keyByApiKey.set(row.apiKey, entry);

      const existing = this.poolByModel.get(row.model) || [];
      existing.push(entry);
      this.poolByModel.set(row.model, existing);
    }

    // Sort each model's keys: active first, then by least recently used
    for (const [model, keys] of this.poolByModel) {
      keys.sort((a, b) => {
        if (a.status === "active" && b.status !== "active") return -1;
        if (a.status !== "active" && b.status === "active") return 1;
        return (a.lastUsedAt || "").localeCompare(b.lastUsedAt || "");
      });
    }

    this.hydrated = true;
  }

  /** Ensure pool is hydrated before operations. */
  private ensureHydrated(): void {
    if (!this.hydrated) {
      // Attempt sync hydrate
      const rows = getAllPekpikKeys();
      for (const row of rows) {
        const entry: PekpikKeyEntry = { ...row, cooldownUntil: null };
        this.keyByApiKey.set(row.apiKey, entry);
        const existing = this.poolByModel.get(row.model) || [];
        existing.push(entry);
        this.poolByModel.set(row.model, existing);
      }
      this.hydrated = true;
    }
  }

  /** Get all active keys for a model. */
  getKeysForModel(model: string): PekpikKeyEntry[] {
    this.ensureHydrated();
    const keys = this.poolByModel.get(model);
    if (!keys) return [];

    const now = Date.now();
    return keys.filter(
      (k) =>
        k.status === "active" &&
        (!k.cooldownUntil || k.cooldownUntil < now)
    );
  }

  /** Select best key for a model using round-robin. Returns null if none available. */
  selectBestKey(model: string): PekpikKeyEntry | null {
    const available = this.getKeysForModel(model);
    if (available.length === 0) return null;

    const idx = this.rrIndex.get(model) || 0;
    const clamped = idx % available.length;
    const selected = available[clamped];

    // Advance index for next call
    this.rrIndex.set(model, clamped + 1);

    // Update last used
    selected.lastUsedAt = new Date().toISOString();

    return selected;
  }

  /** Mark a key as successfully used. */
  markKeySuccess(apiKey: string): void {
    const entry = this.keyByApiKey.get(apiKey);
    if (!entry) return;

    entry.failureCount = 0;
    entry.lastSuccessAt = new Date().toISOString();
    entry.lastUsedAt = new Date().toISOString();
    entry.cooldownUntil = null;

    // If was rate_limited, reactivate
    if (entry.status === "rate_limited") {
      entry.status = "active";
    }

    updatePekpikKeyUsage(entry.id, true);
  }

  /** Mark a key as failed with specific error. */
  markKeyFailed(apiKey: string, error: string): void {
    const entry = this.keyByApiKey.get(apiKey);
    if (!entry) return;

    entry.failureCount++;
    entry.lastError = error;
    entry.lastUsedAt = new Date().toISOString();

    // Determine action based on error
    const lower = error.toLowerCase();
    if (lower.includes("401") || lower.includes("invalid key") || lower.includes("unauthorized")) {
      entry.status = "expired";
      updatePekpikKeyStatus(entry.id, "expired", error);
    } else if (lower.includes("403") || lower.includes("forbidden") || lower.includes("insufficient balance")) {
      entry.status = "disabled";
      updatePekpikKeyStatus(entry.id, "disabled", error);
    } else if (lower.includes("429") || lower.includes("rate limit") || lower.includes("quota exceeded")) {
      entry.status = "rate_limited";
      entry.cooldownUntil = Date.now() + 60_000; // 1 min cooldown
      updatePekpikKeyStatus(entry.id, "rate_limited", error);
    } else if (entry.failureCount >= 3) {
      entry.status = "disabled";
      updatePekpikKeyStatus(entry.id, "disabled", error);
    }

    updatePekpikKeyUsage(entry.id, false);
  }

  /** Add/replace keys from scraper. */
  addKeys(entries: PekpikKeyEntry[]): void {
    for (const entry of entries) {
      const existing = this.keyByApiKey.get(entry.apiKey);
      if (existing) {
        // Update in-place
        existing.model = entry.model;
        existing.status = entry.status;
        existing.budget = entry.budget;
        existing.rateLimit = entry.rateLimit;
        existing.expiresAt = entry.expiresAt;
        existing.heuristicRemainingBudget = entry.heuristicRemainingBudget;
      } else {
        this.keyByApiKey.set(entry.apiKey, entry);
        const modelKeys = this.poolByModel.get(entry.model) || [];
        modelKeys.push(entry);
        this.poolByModel.set(entry.model, modelKeys);
      }
    }
  }

  /** Remove expired keys from memory. */
  removeExpiredKeys(): void {
    const now = new Date().toISOString();
    for (const [model, keys] of this.poolByModel) {
      const filtered = keys.filter((k) => !(k.expiresAt && k.expiresAt < now));
      if (filtered.length === 0) {
        this.poolByModel.delete(model);
      } else {
        this.poolByModel.set(model, filtered);
      }
    }
    // Also remove from keyByApiKey
    for (const [apiKey, entry] of this.keyByApiKey) {
      if (entry.expiresAt && entry.expiresAt < now) {
        this.keyByApiKey.delete(apiKey);
      }
    }
  }

  /** Get aggregate pool metrics. */
  getMetrics(): PoolMetrics {
    this.ensureHydrated();
    let total = 0;
    let active = 0;
    let disabled = 0;
    let rateLimited = 0;
    let expired = 0;
    const keysPerModel: Record<string, number> = {};

    for (const [model, keys] of this.poolByModel) {
      const modelActive = keys.filter((k) => k.status === "active").length;
      if (modelActive > 0) keysPerModel[model] = modelActive;

      for (const k of keys) {
        total++;
        switch (k.status) {
          case "active": active++; break;
          case "disabled": disabled++; break;
          case "rate_limited": rateLimited++; break;
          case "expired": expired++; break;
        }
      }
    }

    return {
      totalKeys: total,
      activeKeys: active,
      disabledKeys: disabled,
      rateLimitedKeys: rateLimited,
      expiredKeys: expired,
      modelsWithKeys: Object.keys(keysPerModel).length,
      keysPerModel,
    };
  }

  /** Get count of active keys. */
  getActiveKeyCount(): number {
    return this.getMetrics().activeKeys;
  }

  /** Get list of models that have active keys. */
  getModelsWithKeys(): string[] {
    this.ensureHydrated();
    const models: string[] = [];
    for (const [model, keys] of this.poolByModel) {
      if (keys.some((k) => k.status === "active")) {
        models.push(model);
      }
    }
    return models.sort();
  }

  /** Check if pool has been hydrated. */
  isHydrated(): boolean {
    return this.hydrated;
  }
}