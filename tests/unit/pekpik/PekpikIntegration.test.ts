/**
 * PekpikFree LLM — Integration tests.
 *
 * Tests the complete Pekpik integration including provider registration,
 * key pool functionality, and executor behavior.
 */
import { describe, it, expect, beforeAll, afterAll } from "node:test";
import assert from "node:assert";
import { pekpikProvider } from "../../../src/lib/pekpik/PekpikFreeLLMProvider.ts";
import { PekpikKeyPool } from "../../../src/lib/pekpik/PekpikKeyPool.ts";
import { PekpikKeyScraper } from "../../../src/lib/pekpik/PekpikKeyScraper.ts";
import { PekpikFailureDetector } from "../../../src/lib/pekpik/PekpikFailureDetector.ts";
import { getRegistryEntry } from "../../../open-sse/config/providerRegistry.ts";
import { getExecutor } from "../../../open-sse/executors/index.ts";
import { AI_PROVIDERS } from "../../../src/shared/constants/providers.ts";

describe("PekpikFreeLLM Integration", () => {
  beforeAll(async () => {
    // Ensure key pool is hydrated
    await pekpikProvider.getKeyPool().hydrate();
  });

  it("should register Pekpik provider in constants", () => {
    const provider = AI_PROVIDERS["pekpik-free-llm"];
    assert.ok(provider, "Pekpik provider should be registered");
    assert.strictEqual(provider.id, "pekpik-free-llm");
    assert.strictEqual(provider.alias, "pekpik");
    assert.strictEqual(provider.name, "Pekpik Free LLM");
    assert.strictEqual(provider.icon, "auto_awesome");
    assert.strictEqual(provider.color, "#00A67E");
    assert.strictEqual(provider.freeNote, "Shared free keys rotated daily from GitHub repo");
    assert.strictEqual(provider.noAuth, true);
    assert.strictEqual(provider.hasFree, true);
  });

  it("should register Pekpik provider in registry", () => {
    const entry = getRegistryEntry("pekpik-free-llm");
    assert.ok(entry, "Pekpik registry entry should exist");
    assert.strictEqual(entry.id, "pekpik-free-llm");
    assert.strictEqual(entry.alias, "pekpik");
    assert.strictEqual(entry.format, "openai");
    assert.strictEqual(entry.executor, "pekpik");
    assert.strictEqual(entry.baseUrl, "https://aiapiv2.pekpik.com/v1/chat/completions");
    assert.deepStrictEqual(entry.baseUrls, ["https://aiapiv2.pekpik.com/v1/chat/completions"]);
    assert.strictEqual(entry.authType, "apikey");
    assert.strictEqual(entry.authHeader, "bearer");

    // Check models
    const expectedModels = [
      { id: "deepseek-chat", name: "DeepSeek Chat (Pekpik)" },
      { id: "claude-opus-4-7", name: "Claude Opus 4-7 (Pekpik)" },
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro (Pekpik)" },
      { id: "smart-chat", name: "Smart Chat (Pekpik)" },
    ];

    assert.deepStrictEqual(entry.models, expectedModels);
  });

  it("should register Pekpik executor", () => {
    const executor = getExecutor("pekpik");
    assert.ok(executor, "Pekpik executor should be registered");
    assert.strictEqual(executor.constructor.name, "PekpikExecutor");
  });

  it("should initialize Pekpik provider singleton", () => {
    const instance1 = pekpikProvider;
    const instance2 = pekpikProvider;
    assert.strictEqual(instance1, instance2, "Pekpik provider should be singleton");
  });

  it("should initialize key pool", () => {
    const pool = pekpikProvider.getKeyPool();
    assert.ok(pool instanceof PekpikKeyPool, "Key pool should be instance of PekpikKeyPool");
  });

  it("should initialize scraper", () => {
    const scraper = pekpikProvider.getScraper();
    assert.ok(scraper instanceof PekpikKeyScraper, "Scraper should be instance of PekpikKeyScraper");
  });

  it("should initialize failure detector", () => {
    const detector = pekpikProvider.getFailureDetector();
    assert.ok(detector instanceof PekpikFailureDetector, "Failure detector should be instance of PekpikFailureDetector");
  });

  it("should get available models", () => {
    const models = pekpikProvider.getAvailableModels();
    // This may be empty if no keys are available, but should not throw
    assert.ok(Array.isArray(models), "Available models should be an array");
  });

  it("should get all potential models", () => {
    const models = pekpikProvider.getAllPotentialModels();
    assert.ok(models.length > 0, "Should have potential models");
    assert.ok(models.includes("deepseek-chat"), "Should include deepseek-chat");
    assert.ok(models.includes("claude-opus-4-7"), "Should include claude-opus-4-7");
    assert.ok(models.includes("gemini-2.5-pro"), "Should include gemini-2.5-pro");
    assert.ok(models.includes("smart-chat"), "Should include smart-chat");
  });

  it("should check if model is available", () => {
    const isAvailable = pekpikProvider.isModelAvailable("deepseek-chat");
    // This may be false if no keys are available, but should not throw
    assert.strictEqual(typeof isAvailable, "boolean", "isModelAvailable should return boolean");
  });

  it("should select key for model", () => {
    const key = pekpikProvider.selectKeyForModel("deepseek-chat");
    // This may be null if no keys are available, but should not throw
    assert.ok(key === null || typeof key === "object", "selectKeyForModel should return object or null");
  });
});

// Test Pekpik executor functionality
describe("PekpikExecutor Integration", () => {
  it("should get Pekpik executor", () => {
    const executor = getExecutor("pekpik");
    assert.ok(executor, "Should get Pekpik executor");
    assert.strictEqual(executor.constructor.name, "PekpikExecutor");
  });
});