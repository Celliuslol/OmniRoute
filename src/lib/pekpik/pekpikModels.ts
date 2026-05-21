/**
 * PekpikFree LLM — Model constants and type definitions.
 *
 * Models that may be available via the Pekpik endpoint.
 * Actual availability depends on which keys are in the current pool.
 */

export const PEKPIK_MODELS = [
  "deepseek-chat",
  "deepseek-reasoner",
  "claude-opus-4-7",
  "claude-sonnet-4-6",
  "claude-haiku-4-5",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-5.4-nano",
  "gpt-5.4-pro",
  "gpt-4o",
  "kimi-k2.5",
  "grok-4.20-beta",
  "grok-4.20-multi-agent-beta",
  "smart-chat",
  "text-embedding-3-small",
] as const;

export type PekpikModel = (typeof PEKPIK_MODELS)[number];

/** Default context lengths per model (approximate). */
export const PEKPIK_MODEL_CONTEXTS: Record<string, number> = {
  "deepseek-chat": 128000,
  "deepseek-reasoner": 128000,
  "claude-opus-4-7": 200000,
  "claude-sonnet-4-6": 200000,
  "claude-haiku-4-5": 200000,
  "gemini-2.5-pro": 1000000,
  "gemini-2.5-flash": 1000000,
  "gpt-5.4": 128000,
  "gpt-5.4-mini": 128000,
  "gpt-5.4-nano": 128000,
  "gpt-5.4-pro": 128000,
  "gpt-4o": 128000,
  "kimi-k2.5": 128000,
  "grok-4.20-beta": 131072,
  "grok-4.20-multi-agent-beta": 131072,
  "smart-chat": 128000,
  "text-embedding-3-small": 8191,
};

/** Model capabilities lookup. */
export const PEKPIK_MODEL_CAPABILITIES: Record<string, { chat: boolean; embedding: boolean; vision: boolean }> = {
  "deepseek-chat": { chat: true, embedding: false, vision: true },
  "deepseek-reasoner": { chat: true, embedding: false, vision: false },
  "claude-opus-4-7": { chat: true, embedding: false, vision: true },
  "claude-sonnet-4-6": { chat: true, embedding: false, vision: true },
  "claude-haiku-4-5": { chat: true, embedding: false, vision: true },
  "gemini-2.5-pro": { chat: true, embedding: false, vision: true },
  "gemini-2.5-flash": { chat: true, embedding: false, vision: true },
  "gpt-5.4": { chat: true, embedding: false, vision: true },
  "gpt-5.4-mini": { chat: true, embedding: false, vision: true },
  "gpt-5.4-nano": { chat: true, embedding: false, vision: true },
  "gpt-5.4-pro": { chat: true, embedding: false, vision: true },
  "gpt-4o": { chat: true, embedding: false, vision: true },
  "kimi-k2.5": { chat: true, embedding: false, vision: true },
  "grok-4.20-beta": { chat: true, embedding: false, vision: false },
  "grok-4.20-multi-agent-beta": { chat: true, embedding: false, vision: false },
  "smart-chat": { chat: true, embedding: false, vision: false },
  "text-embedding-3-small": { chat: false, embedding: true, vision: false },
};