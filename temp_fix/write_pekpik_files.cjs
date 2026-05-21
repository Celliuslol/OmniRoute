const fs = require('fs');
const path = require('path');

// 1. PekpikKeyPool.ts - the in-memory key pool
function writeKeyPool() {
  const code = `import { PekpikKeyRow, getAllPekpikKeys, updatePekpikKeyStatus, updatePekpikKeyUsage } from "../db/pekpikKeys.ts";

export interface PekpikKeyEntry extends PekpikKeyRow {
  cooldownUntil: number | null;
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
  private poolByModel: Map<string, PekpikKeyEntry[]> = new Map();
  private keyByApiKey: Map<string, PekpikKeyEntry> = new Map();
  private rrIndex: Map<string, number> = new Map();
  private hydrated = false;

  private constructor() {}

  static getInstance(): PekpikKeyPool {
    if (!PekpikKeyPool.instance) { PekpikKeyPool.instance = new PekpikKeyPool(); }
    return PekpikKeyPool.instance;
  }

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
    for (const [, keys] of this.poolByModel) {
      keys.sort((a, b) => {
        if (a.status === "active" && b.status !== "active") return -1;
        if (a.status !== "active" && b.status === "active") return 1;
        return (a.lastUsedAt || "").localeCompare(b.lastUsedAt || "");
      });
    }
    this.hydrated = true;
  }

  private ensureHydrated(): void {
    if (!this.hydrated) {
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

  getKeysForModel(model: string): PekpikKeyEntry[] {
    this.ensureHydrated();
    const keys = this.poolByModel.get(model);
    if (!keys) return [];
    const now = Date.now();
    return keys.filter((k) => k.status === "active" && (!k.cooldownUntil || k.cooldownUntil < now));
  }

  selectBestKey(model: string): PekpikKeyEntry | null {
    const available = this.getKeysForModel(model);
    if (available.length === 0) return null;
    const idx = this.rrIndex.get(model) || 0;
    const clamped = idx % available.length;
    const selected = available[clamped];
    this.rrIndex.set(model, clamped + 1);
    selected.lastUsedAt = new Date().toISOString();
    return selected;
  }

  markKeySuccess(apiKey: string): void {
    const entry = this.keyByApiKey.get(apiKey);
    if (!entry) return;
    entry.failureCount = 0;
    entry.lastSuccessAt = new Date().toISOString();
    entry.lastUsedAt = new Date().toISOString();
    entry.cooldownUntil = null;
    if (entry.status === "rate_limited") { entry.status = "active"; }
    updatePekpikKeyUsage(entry.id, true);
  }

  markKeyFailed(apiKey: string, error: string): void {
    const entry = this.keyByApiKey.get(apiKey);
    if (!entry) return;
    entry.failureCount++;
    entry.lastError = error;
    entry.lastUsedAt = new Date().toISOString();
    const lower = error.toLowerCase();
    if (lower.includes("401") || lower.includes("invalid key") || lower.includes("unauthorized")) {
      entry.status = "expired";
      updatePekpikKeyStatus(entry.id, "expired", error);
    } else if (lower.includes("403") || lower.includes("forbidden") || lower.includes("insufficient balance")) {
      entry.status = "disabled";
      updatePekpikKeyStatus(entry.id, "disabled", error);
    } else if (lower.includes("429") || lower.includes("rate limit") || lower.includes("quota exceeded")) {
      entry.status = "rate_limited";
      entry.cooldownUntil = Date.now() + 60000;
      updatePekpikKeyStatus(entry.id, "rate_limited", error);
    } else if (entry.failureCount >= 3) {
      entry.status = "disabled";
      updatePekpikKeyStatus(entry.id, "disabled", error);
    }
    updatePekpikKeyUsage(entry.id, false);
  }

  addKeys(entries: PekpikKeyEntry[]): void {
    for (const entry of entries) {
      const existing = this.keyByApiKey.get(entry.apiKey);
      if (existing) {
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

  removeExpiredKeys(): void {
    const now = new Date().toISOString();
    for (const [model, keys] of this.poolByModel) {
      const filtered = keys.filter((k) => !(k.expiresAt && k.expiresAt < now));
      if (filtered.length === 0) { this.poolByModel.delete(model); }
      else { this.poolByModel.set(model, filtered); }
    }
    for (const [apiKey, entry] of this.keyByApiKey) {
      if (entry.expiresAt && entry.expiresAt < now) { this.keyByApiKey.delete(apiKey); }
    }
  }

  getMetrics(): PoolMetrics {
    this.ensureHydrated();
    let total = 0, active = 0, disabled = 0, rateLimited = 0, expired = 0;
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
    return { totalKeys: total, activeKeys: active, disabledKeys: disabled, rateLimitedKeys: rateLimited, expiredKeys: expired, modelsWithKeys: Object.keys(keysPerModel).length, keysPerModel };
  }

  getActiveKeyCount(): number { return this.getMetrics().activeKeys; }

  getModelsWithKeys(): string[] {
    this.ensureHydrated();
    const models: string[] = [];
    for (const [model, keys] of this.poolByModel) {
      if (keys.some((k) => k.status === "active")) { models.push(model); }
    }
    return models.sort();
  }

  isHydrated(): boolean { return this.hydrated; }
}`;
  fs.writeFileSync('src/lib/pekpik/PekpikKeyPool.ts', code);
  console.log('PekpikKeyPool.ts written, bytes:', code.length);
  // Verify
  const v = fs.readFileSync('src/lib/pekpik/PekpikKeyPool.ts', 'utf8');
  console.log('  has import:', v.includes('import'));
  console.log('  has export class:', v.includes('export class'));
}

// 2. PekpikFailureDetector.ts
function writeFailureDetector() {
  const code = `import { PekpikKeyPool } from "./PekpikKeyPool.ts";

export class PekpikFailureDetector {
  private static instance: PekpikFailureDetector;
  private keyPool: PekpikKeyPool | null = null;

  private constructor() {}

  static getInstance(): PekpikFailureDetector {
    if (!PekpikFailureDetector.instance) { PekpikFailureDetector.instance = new PekpikFailureDetector(); }
    return PekpikFailureDetector.instance;
  }

  initialize(keyPool: PekpikKeyPool): void { this.keyPool = keyPool; }

  analyze(response: Response, apiKey: string): { shouldRetry: boolean; markDisabled: boolean; reason?: string } {
    const statusAction = this.detectFromStatusCode(response.status);
    if (statusAction.action !== "ok") {
      if (this.keyPool) this.keyPool.markKeyFailed(apiKey, statusAction.reason);
      return { shouldRetry: statusAction.action === "cooldown", markDisabled: statusAction.action === "disable", reason: statusAction.reason };
    }
    return { shouldRetry: false, markDisabled: false };
  }

  analyzeError(error: any, apiKey: string): void {
    if (!this.keyPool) return;
    this.keyPool.markKeyFailed(apiKey, error.message || String(error));
  }

  private detectFromStatusCode(status: number): { action: string; reason: string } {
    switch (status) {
      case 200: case 201: return { action: "ok", reason: "" };
      case 401: return { action: "disable", reason: "HTTP 401 Unauthorized - key likely expired or invalid" };
      case 403: return { action: "disable", reason: "HTTP 403 Forbidden - key disabled or insufficient balance" };
      case 429: return { action: "cooldown", reason: "HTTP 429 Rate Limited - cooling down 60s" };
      case 500: case 502: case 503: return { action: "cooldown", reason: "HTTP " + status + " Server Error - temporary" };
      default:
        if (status >= 400) return { action: "cooldown", reason: "HTTP " + status + " - unexpected client error" };
        return { action: "ok", reason: "" };
    }
  }
}`;
  fs.writeFileSync('src/lib/pekpik/PekpikFailureDetector.ts', code);
  console.log('PekpikFailureDetector.ts written, bytes:', code.length);
}

// 3. PekpikModels.ts
function writeModels() {
  const code = `import { PekpikKeyPool } from "./PekpikKeyPool.ts";
import { getAllPekpikKeys } from "../db/pekpikKeys.ts";

export interface PekpikModelInfo {
  id: string;
  name: string;
  activeKeyCount: number;
}

export class PekpikModels {
  private keyPool: PekpikKeyPool;

  constructor(keyPool: PekpikKeyPool) { this.keyPool = keyPool; }

  getModels(): PekpikModelInfo[] {
    const keys = getAllPekpikKeys();
    const modelCounts: Record<string, number> = {};
    for (const k of keys) {
      if (k.status === "active") { modelCounts[k.model] = (modelCounts[k.model] || 0) + 1; }
    }
    return Object.entries(modelCounts).map(([model, count]) => ({
      id: model,
      name: model === "smart-chat" ? "Smart Chat (auto-routed)" : model,
      activeKeyCount: count,
    }));
  }

  getModelIds(): string[] {
    return this.getModels().map((m) => m.id);
  }

  hasActiveKeys(model: string): boolean {
    return this.getModels().some((m) => m.id === model && m.activeKeyCount > 0);
  }
}`;
  fs.writeFileSync('src/lib/pekpik/PekpikModels.ts', code);
  console.log('PekpikModels.ts written, bytes:', code.length);
}

// 4. PekpikDashboard.ts
function writeDashboard() {
  const code = `import { PekpikKeyPool, PoolMetrics } from "./PekpikKeyPool.ts";
import { PekpikModels, PekpikModelInfo } from "./PekpikModels.ts";
import { getPekpikKeyMetrics } from "../db/pekpikKeys.ts";

export interface DashboardData {
  poolMetrics: PoolMetrics;
  dbMetrics: any;
  models: PekpikModelInfo[];
  lastScrapedAt: string | null;
  hydrated: boolean;
}

export class PekpikDashboard {
  private keyPool: PekpikKeyPool;
  private models: PekpikModels;
  private lastScrapedAt: string | null = null;

  constructor(keyPool: PekpikKeyPool, models: PekpikModels) {
    this.keyPool = keyPool;
    this.models = models;
  }

  markScraped(): void { this.lastScrapedAt = new Date().toISOString(); }

  getDashboard(): DashboardData {
    return {
      poolMetrics: this.keyPool.getMetrics(),
      dbMetrics: getPekpikKeyMetrics(),
      models: this.models.getModels(),
      lastScrapedAt: this.lastScrapedAt,
      hydrated: this.keyPool.isHydrated(),
    };
  }
}`;
  fs.writeFileSync('src/lib/pekpik/PekpikDashboard.ts', code);
  console.log('PekpikDashboard.ts written, bytes:', code.length);
}

// 5. PekpikFreeLLMProvider.ts (exports singleton instances)
function writeFreeLLMProvider() {
  const code = `import { PekpikKeyPool } from "./PekpikKeyPool.ts";
import { PekpikKeyScraper } from "./PekpikKeyScraper.ts";
import { PekpikFailureDetector } from "./PekpikFailureDetector.ts";
import { PekpikModels } from "./PekpikModels.ts";
import { PekpikDashboard } from "./PekpikDashboard.ts";

const keyPool = PekpikKeyPool.getInstance();
const models = new PekpikModels(keyPool);
const dashboard = new PekpikDashboard(keyPool, models);
const failureDetector = PekpikFailureDetector.getInstance();
failureDetector.initialize(keyPool);
const scraper = new PekpikKeyScraper(keyPool);

export const pekpikFreeLLMProvider = {
  keyPool,
  models,
  dashboard,
  failureDetector,
  scraper,
};

export async function initializePekpik(): Promise<void> {
  await keyPool.hydrate();
  await scraper.start();
  dashboard.markScraped();
  console.log("[PekpikFreeLLMProvider] Initialized - keys:", keyPool.getActiveKeyCount());
}`;
  fs.writeFileSync('src/lib/pekpik/PekpikFreeLLMProvider.ts', code);
  console.log('PekpikFreeLLMProvider.ts written, bytes:', code.length);
}

// 6. SCRAPER-CLI.MJS
function writeScraperCli() {
  const code = `#!/usr/bin/env node

import { PekpikKeyPool } from "./PekpikKeyPool.ts";
import { PekpikKeyScraper } from "./PekpikKeyScraper.ts";

async function main() {
  const pool = PekpikKeyPool.getInstance();
  await pool.hydrate();
  const scraper = new PekpikKeyScraper(pool);
  const result = await scraper.scrapeNow();
  console.log("Scrape result:", JSON.stringify(result, null, 2));
  const metrics = pool.getMetrics();
  console.log("Pool metrics:", JSON.stringify(metrics, null, 2));
  process.exit(result.errors.length > 0 ? 1 : 0);
}

main().catch(console.error);`;
  fs.writeFileSync('src/lib/pekpik/Scraper-cli.mjs', code);
  console.log('Scraper-cli.mjs written, bytes:', code.length);
}

// RUN ALL
writeKeyPool();
writeFailureDetector();
writeModels();
writeDashboard();
writeFreeLLMProvider();
writeScraperCli();

console.log('\\nAll pekpik files written successfully');