#!/usr/bin/env node
/**
 * PekpikFree LLM Key Scraper — Standalone Worker
 *
 * Usage:
 *   node dist/lib/pekpik/scraper-cli.mjs
 *   node dist/lib/pekpik/scraper-cli.mjs --once
 *   node dist/lib/pekpik/scraper-cli.mjs --interval 7200000
 */

// This is a ESM script meant to be run as a standalone process
import { createRequire } from "module";
const require = createRequire(import.meta.url);

// Parse CLI args
const args = process.argv.slice(2);
const onceFlag = args.includes("--once");
const intervalIndex = args.indexOf("--interval");
const customInterval = intervalIndex >= 0 ? parseInt(args[intervalIndex + 1], 10) : null;

const POLL_INTERVAL = customInterval || 4 * 60 * 60 * 1000; // default 4 hours

async function main() {
  console.log("[PekpikScraper] Starting...");
  console.log(`[PekpikScraper] Mode: ${onceFlag ? "single scrape" : `polling every ${POLL_INTERVAL}ms`}`);

  // Dynamic import of TypeScript modules (assumes compiled output)
  let PekpikKeyPool, PekpikKeyScraper;
  try {
    // Try dist path first (compiled output)
    const poolModule = require("../../dist/lib/pekpik/PekpikKeyPool.js");
    const scraperModule = require("../../dist/lib/pekpik/PekpikKeyScraper.js");
    PekpikKeyPool = poolModule.PekpikKeyPool;
    PekpikKeyScraper = scraperModule.PekpikKeyScraper;
  } catch (e) {
    console.error("[PekpikScraper] Failed to load modules. Ensure project is built:", e.message);
    process.exit(1);
  }

  // Initialize key pool and scraper
  const keyPool = PekpikKeyPool.getInstance();
  await keyPool.hydrate();
  console.log(`[PekpikScraper] Pool hydrated: ${keyPool.getActiveKeyCount()} active keys`);

  const scraper = new PekpikKeyScraper(keyPool);

  // Single scrape mode
  if (onceFlag) {
    console.log("[PekpikScraper] Running single scrape...");
    const result = await scraper.scrapeNow();
    console.log(
      `[PekpikScraper] Result: +${result.added} new, ${result.updated} updated, ${result.expired} expired`
    );
    if (result.errors.length > 0) {
      for (const err of result.errors) {
        console.error(`[PekpikScraper] Error: ${err}`);
      }
    }
    const metrics = keyPool.getMetrics();
    console.log(`[PekpikScraper] Pool now has ${metrics.activeKeys} active keys across ${metrics.modelsWithKeys} models`);
    process.exit(0);
  }

  // Continuous polling mode
  console.log("[PekpikScraper] Running initial scrape...");
  await scraper.scrapeNow();
  console.log(`[PekpikScraper] Polling every ${POLL_INTERVAL}ms...`);

  // Graceful shutdown
  process.on("SIGTERM", () => {
    console.log("[PekpikScraper] SIGTERM received, shutting down...");
    scraper.stop();
    process.exit(0);
  });

  process.on("SIGINT", () => {
    console.log("[PekpikScraper] SIGINT received, shutting down...");
    scraper.stop();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("[PekpikScraper] Fatal error:", err);
  process.exit(1);
});