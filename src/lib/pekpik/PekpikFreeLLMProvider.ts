/**
 * PekpikFree LLM — Core provider class.
 *
 * Orchestrates key pool, scraper, and failure detector.
 * Exported singleton used by executor, dashboard, and API routes.
 */

import { PekpikKeyPool, PekpikKeyEntry } from "./PekpikKeyPool.ts";
import { PekpikKeyScraper, ScrapeResult } from "./PekpikKeyScraper.ts";
import { PekpikFailureDetector } from "./PekpikFailureDetector.ts";
import { PEKPIK_MODELS, PEKPIK_MODEL_CONTEXTS } from "./PekpikModels.ts";

export class PekpikFreeLLMProvider {
  private static instance: PekpikFreeLLMProvider;
  private keyPool: PekpikKeyPool;
  private scraper: PekpikKeyScraper;
  private failureDetector: PekpikFailureDetector;

  private constructor() {
    this.keyPool = PekpikKeyPool.getInstance();
    this.scraper = new PekpikKeyScraper(this.keyPool);
    this.failureDetector = PekpikFailureDetector.getInstance();
    this.failureDetector.initialize(this.keyPool);
  }

  static getInstance(): PekpikFreeLLMProvider {
    if (!PekpikFreeLLMProvider.instance) {
      PekpikFreeLLMProvider.instance = new PekpikFreeLLMProvider();
    }
    return PekpikFreeLLMProvider.instance;
  }

  /** Hydrate pool from DB on startup. */
  async initialize(): Promise<void> {
    await this.keyPool.hydrate();
  }

  // ── Key Selection ──────────────────────────────────────────────

  /**
   * Select best available key for requested model.
   * Tries exact model match first, then falls back to "smart-chat".
   */
  selectKeyForModel(model: string): PekpikKeyEntry | null {
    let key = this.keyPool.selectBestKey(model);
    if (!key && model !== "smart-chat") {
      key = this.keyPool.selectBestKey("smart-chat");
    }
    return key;
  }

  /** Report key result after request completes. */
  reportKeyResult(
    keyId: number,
    success: boolean,
    error?: { status: number; body: string },
  ): void {
    if (success) {
      this.keyPool.markKeySuccess(keyId.toString());
    } else if (error) {
      this.keyPool.markKeyFailed(
        keyId.toString(),
        `${error.status}: ${error.body.slice(0, 200)}`,
      );
    }
  }

  // ── Scraper ────────────────────────────────────────────────────

  getScraper(): PekpikKeyScraper {
    return this.scraper;
  }

  async scrapeNow(): Promise<ScrapeResult> {
    return this.scraper.scrapeNow();
  }

  startScraper(): void {
    this.scraper.start().catch((err) => {
      console.error("[PekpikProvider] Scraper start error:", err);
    });
  }

  stopScraper(): void {
    this.scraper.stop();
  }

  // ── Key Pool Access ────────────────────────────────────────────

  getKeyPool(): PekpikKeyPool {
    return this.keyPool;
  }

  // ── Models ─────────────────────────────────────────────────────

  /** Get models with at least one active key in pool. */
  getAvailableModels(): string[] {
    return this.keyPool.getModelsWithKeys();
  }

  /** All models Pekpik could potentially serve. */
  getAllPotentialModels(): string[] {
    return [.....PEKPIK_MODELS];
  }

  /** Get context length for a model. */
  getContextLength(model: string): number {
    return PEKPIK_MODEL_CONTEXTS[model] || 128000;
  }
}

// Singleton export for executor and API routes
export const pekpikProvider = PekpikFreeLLMProvider.getInstance();