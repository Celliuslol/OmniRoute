/**
 * PekpikFree LLM — Failure detector for API key health.
 *
 * Analyzes HTTP response status codes and error bodies to determine
 * whether a key should be cooldowned, disabled, or marked expired.
 */

import { PekpikKeyPool } from "./PekpikKeyPool.ts";

export class PekpikFailureDetector {
  private static instance: PekpikFailureDetector;
  private keyPool: PekpikKeyPool | null = null;

  private constructor() {}

  static getInstance(): PekpikFailureDetector {
    if (!PekpikFailureDetector.instance) {
      PekpikFailureDetector.instance = new PekpikFailureDetector();
    }
    return PekpikFailureDetector.instance;
  }

  initialize(keyPool: PekpikKeyPool): void {
    this.keyPool = keyPool;
  }

  /**
   * Analyze an HTTP response for a given API key.
   * Returns action recommendations.
   */
  analyze(response: Response, apiKey: string): { shouldRetry: boolean; markDisabled: boolean; reason?: string } {
    const statusAction = this.detectFromStatusCode(response.status);
    if (statusAction.action !== "ok") {
      if (this.keyPool) {
        this.keyPool.markKeyFailed(apiKey, statusAction.reason);
      }
      return {
        shouldRetry: statusAction.action === "cooldown",
        markDisabled: statusAction.action === "disable",
        reason: statusAction.reason,
      };
    }

    const bodyAction = this.detectFromErrorBody(response.body);
    if (bodyAction.action !== "ok") {
      if (this.keyPool) {
        this.keyPool.markKeyFailed(apiKey, bodyAction.reason);
      }
      return {
        shouldRetry: bodyAction.action === "cooldown",
        markDisabled: bodyAction.action === "disable",
        reason: bodyAction.reason,
      };
    }

    // Success — mark healthy
    if (this.keyPool) {
      this.keyPool.markKeySuccess(apiKey);
    }
    return { shouldRetry: false, markDisabled: false };
  }

  /**
   * Analyze an error object (network error, timeout, etc.).
   * Increments failure count; disables key after 3 consecutive failures.
   */
  analyzeError(error: any, apiKey: string): void {
    if (!this.keyPool) return;
    const msg = error?.message || String(error);
    this.keyPool.markKeyFailed(apiKey, msg);
  }

  private detectFromStatusCode(status: number): { action: string; reason: string } {
    switch (status) {
      case 200:
      case 201:
        return { action: "ok", reason: "" };
      case 401:
        return { action: "disable", reason: "HTTP 401 Unauthorized — key likely expired or invalid" };
      case 403:
        return { action: "disable", reason: "HTTP 403 Forbidden — key disabled or insufficient balance" };
      case 429:
        return { action: "cooldown", reason: "HTTP 429 Rate Limited — cooling down 60s" };
      case 500:
      case 502:
      case 503:
        return { action: "cooldown", reason: `HTTP ${status} Server Error — temporary` };
      default:
        if (status >= 400) {
          return { action: "cooldown", reason: `HTTP ${status} — unexpected client error` };
        }
        return { action: "ok", reason: "" };
    }
  }

  private detectFromErrorBody(body: ReadableStream<Uint8Array> | null): { action: string; reason: string } {
    // Can't read body stream here; returned as-best-effort
    // Actual body analysis should be done in the executor layer
    return { action: "ok", reason: "" };
  }
}