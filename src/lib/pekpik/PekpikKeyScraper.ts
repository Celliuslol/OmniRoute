/**
 * PekpikFree LLM — Background key scraper worker.
 *
 * Fetches the GitHub README containing free API keys,
 * parses the markdown tables, and updates the key pool.
 *
 * Designed for README format resilience with multiple
 * parsing fallback strategies.
 */

import { PekpikKeyPool, PekpikKeyEntry } from "./PekpikKeyPool.ts";
import { upsertPekpikKey, deleteExpiredPekpikKeys, updatePekpikKeyChecked } from "../db/pekpikKeys.ts";

const README_URL = "https://raw.githubusercontent.com/alistaitsacle/free-llm-api-keys/main/README.md";
const DEFAULT_POLL_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

export interface ScrapeResult {
  added: number;
  updated: number;
  expired: number;
  errors: string[];
}

export class PekpikKeyScraper {
  private timer: ReturnType<typeof setInterval> | null = null;
  private keyPool: PekpikKeyPool;
  private pollIntervalMs: number;

  constructor(keyPool: PekpikKeyPool, pollIntervalMs = DEFAULT_POLL_INTERVAL_MS) {
    this.keyPool = keyPool;
    this.pollIntervalMs = pollIntervalMs;
  }

  /** Start periodic polling. */
  async start(): Promise<void> {
    if (this.timer) return;

    // Initial scrape
    await this.scrapeNow();

    // Periodic polling
    this.timer = setInterval(() => {
      this.scrapeNow().catch((err) => {
        console.error("[PekpikScraper] Poll error:", err);
      });
    }, this.pollIntervalMs);
  }

  /** Stop polling. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Perform a scrape immediately. */
  async scrapeNow(): Promise<ScrapeResult> {
    const result: ScrapeResult = { added: 0, updated: 0, expired: 0, errors: [] };

    try {
      const markdown = await this.fetchReadme();
      const entries = this.parseReadmeTables(markdown);

      // Update DB and pool
      for (const entry of entries) {
        try {
          upsertPekpikKey({
            apiKey: entry.apiKey,
            model: entry.model,
            status: entry.status,
            budget: entry.budget,
            rateLimit: entry.rateLimit,
            expiresAt: entry.expiresAt,
          });

          // Check if new or update
          const existing = this.keyPool["keyByApiKey"]?.get(entry.apiKey);
          if (existing) {
            result.updated++;
          } else {
            result.added++;
          }
        } catch (err: any) {
          result.errors.push(`Failed to upsert key ${entry.apiKey.substring(0, 8)}...: ${err.message}`);
        }
      }

      // Update pool in memory
      this.keyPool.addKeys(entries as PekpikKeyEntry[]);

      // Clean expired keys
      const expiredCount = deleteExpiredPekpikKeys();
      result.expired = expiredCount;
      this.keyPool.removeExpiredKeys();

      console.log(
        `[PekpikScraper] Scrape complete: +${result.added} new, ${result.updated} updated, ${result.expired} expired`
      );
    } catch (err: any) {
      result.errors.push(`Scrape failed: ${err.message}`);
      console.error("[PekpikScraper] Error:", err);
    }

    return result;
  }

  private async fetchReadme(): Promise<string> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetch(README_URL, {
        signal: controller.signal,
        headers: {
          "User-Agent": "OmniRoute-PekpikScraper/1.0",
          Accept: "text/plain",
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      return await response.text();
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Parse markdown tables from the README.
   *
   * Handles format:
   * ### Section Header `05-21 13:22`
   * | Key | Model | Status | Budget | Rate Limit | Expires | Description |
   * |-----|-------|--------|--------|------------|---------|-------------|
   * | `sk-xxx` | deepseek-chat | 🆕 New | $19 | 20 RPM | 2026-05-23 | ... |
   */
  parseReadmeTables(markdown: string): Array<{
    apiKey: string;
    model: string;
    status: string;
    budget: number;
    rateLimit: number;
    expiresAt: string | null;
  }> {
    const entries: Array<{
      apiKey: string;
      model: string;
      status: string;
      budget: number;
      rateLimit: number;
      expiresAt: string | null;
    }> = [];

    // Strategy 1: Split by ### headers and find pipe tables
    const sections = markdown.split(/(?=^### )/m);

    for (const section of sections) {
      // Skip sections without pipe tables
      if (!section.includes("| Key |") && !section.includes("|  Key  |")) continue;

      const lines = section.split("\n");
      let inTable = false;
      let headerIndices: number[] = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        // Detect table header
        if (line.match(/^\|?\s*Key\s*\|/) && line.includes("Model")) {
          headerIndices = this.parseTableHeader(line);
          inTable = true;
          continue;
        }

        // Skip separator row
        if (inTable && line.match(/^\|?\s*[-:]+\s*\|/)) {
          continue;
        }

        // Parse data rows
        if (inTable && line.startsWith("|")) {
          const entry = this.parseTableRow(line, headerIndices);
          if (entry && entry.apiKey) {
            entries.push(entry);
          }
        } else if (inTable && line === "") {
          // End of table
          inTable = false;
        }
      }
    }

    // Strategy 2: If no entries found, try raw regex parsing
    if (entries.length === 0) {
      const regexEntries = this.parseWithRegex(markdown);
      entries.push(...regexEntries);
    }

    // Deduplicate by apiKey
    const seen = new Set<string>();
    return entries.filter((e) => {
      if (seen.has(e.apiKey)) return false;
      seen.add(e.apiKey);
      return true;
    });
  }

  /** Parse the table header row to map column names to indices. */
  private parseTableHeader(headerLine: string): number[] {
    const columns = headerLine
      .split("|")
      .map((c) => c.trim().toLowerCase())
      .filter((c) => c.length > 0);

    const indices: number[] = [];
    const keyFields = ["key", "api key", "api_key"];
    const modelFields = ["model"];
    const statusFields = ["status"];
    const budgetFields = ["budget"];
    const rateFields = ["rate limit", "rate_limit", "rpm", "ratelimit"];
    const expiresFields = ["expires", "expires at", "expires_at", "expiry"];

    for (let i = 0; i < columns.length; i++) {
      if (keyFields.includes(columns[i])) indices[0] = i;
      if (modelFields.includes(columns[i])) indices[1] = i;
      if (statusFields.includes(columns[i])) indices[2] = i;
      if (budgetFields.includes(columns[i])) indices[3] = i;
      if (rateFields.some((f) => columns[i].includes(f))) indices[4] = i;
      if (expiresFields.some((f) => columns[i].includes(f))) indices[5] = i;
    }

    return indices; // [keyIdx, modelIdx, statusIdx, budgetIdx, rateIdx, expiresIdx]
  }

  /** Parse a single table data row. */
  private parseTableRow(
    rowLine: string,
    indices: number[]
  ): {
    apiKey: string;
    model: string;
    status: string;
    budget: number;
    rateLimit: number;
    expiresAt: string | null;
  } | null {
    const cells = rowLine
      .split("|")
      .map((c) => c.trim())
      .filter((c) => c.length > 0);

    const [keyIdx = 0, modelIdx = 1, statusIdx = 2, budgetIdx = 3, rateIdx = 4, expiresIdx = 5] = indices;

    const rawKey = cells[keyIdx] || "";
    const apiKey = rawKey.replace(/^`|`$/g, "").trim(); // Remove backticks
    const model = (cells[modelIdx] || "").trim();
    const rawStatus = (cells[statusIdx] || "").trim();
    const rawBudget = (cells[budgetIdx] || "").trim();
    const rawRate = (cells[rateIdx] || "").trim();
    const expiresAt = (cells[expiresIdx] || "").trim() || null;

    if (!apiKey || !model) return null;
    if (!apiKey.startsWith("sk-")) return null;

    // Determine status
    let status = "active";
    const statusLower = rawStatus.toLowerCase();
    if (statusLower.includes("expir")) status = "expired";
    else if (statusLower.includes("disable") || statusLower.includes("exhaust")) status = "disabled";
    else if (statusLower.includes("rate") || statusLower.includes("limited")) status = "rate_limited";
    else status = "active"; // 🆕 New → active

    // Parse budget ($XX or XX)
    const budget = parseFloat(rawBudget.replace(/[^0-9.]/g, "")) || 0;

    // Parse rate limit (XX RPM or XX)
    const rateMatch = rawRate.match(/(\d+)/);
    const rateLimit = rateMatch ? parseInt(rateMatch[1], 10) : 20;

    // Validate expires date
    const validatedExpires = expiresAt && expiresAt.length >= 8 ? expiresAt : null;

    return {
      apiKey,
      model,
      status,
      budget,
      rateLimit,
      expiresAt: validatedExpires,
    };
  }

  /**
   * Fallback regex-based parsing if table parsing fails.
   * Looks for patterns like: `sk-xxx` | model-name | status | $XX
   */
  private parseWithRegex(markdown: string): Array<{
    apiKey: string;
    model: string;
    status: string;
    budget: number;
    rateLimit: number;
    expiresAt: string | null;
  }> {
    const entries: Array<{
      apiKey: string;
      model: string;
      status: string;
      budget: number;
      rateLimit: number;
      expiresAt: string | null;
    }> = [];

    // Find all key occurrences and their context
    const keyRegex = /`(sk-[A-Za-z0-9]+)`/g;
    let match: RegExpExecArray | null;

    while ((match = keyRegex.exec(markdown)) !== null) {
      const apiKey = match[1];
      const startPos = Math.max(0, match.index - 200);
      const context = markdown.substring(startPos, match.index + 100);

      // Try to extract model from nearby text
      const modelMatch = context.match(/`sk-[A-Za-z0-9]+`\s*\|\s*([a-z][a-z0-9._-]+(?:-[a-z][a-z0-9._-]+)*)/i);
      const model = modelMatch ? modelMatch[1].trim() : "smart-chat";

      // Try to extract budget
      const budgetMatch = context.match(/\$\s*(\d+\.?\d*)/);
      const budget = budgetMatch ? parseFloat(budgetMatch[1]) : 10;

      // Try to extract rate limit
      const rateMatch = context.match(/(\d+)\s*RPM/);
      const rateLimit = rateMatch ? parseInt(rateMatch[1], 10) : 20;

      // Try to extract expiry
      const expiryMatch = context.match(/(\d{4}-\d{2}-\d{2})/);
      const expiresAt = expiryMatch ? expiryMatch[1] : null;

      entries.push({
        apiKey,
        model,
        status: "active",
        budget,
        rateLimit,
        expiresAt,
      });
    }

    return entries;
  }
}