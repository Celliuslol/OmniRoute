import { BaseExecutor } from "./base.ts";
import { PROVIDERS } from "./config/constants.ts";
import { pekpikProvider } from "@/lib/pekpik/PekpikFreeLLMProvider.ts";

/**
 * PekpikExecutor — OpenAI-compatible Pekpik Free LLM endpoint.
 *
 * Endpoint: https://aiapiv2.pekpik.com/v1/chat/completions
 * Docs: https://pekpik.com/docs (hypothetical)
 *
 * This executor selects appropriate API key from the Pekpik key pool
 * based on requested model, injects it as a Bearer token, and forwards
 * request. It also reports success/failure back to key pool.
 */
export class PekpikExecutor extends BaseExecutor {
  constructor() {
    // Provider ID matches registry entry
    super("pekpik-free-llm", PROVIDERS["pekpik-free-llm"] || { format: "openai" });
  }

  // Pekpik offers single chat completions endpoint; model names are forwarded.
  buildUrl(_model: string, _stream: boolean, urlIndex = 0, _credentials = null): string {
    // No per-model URL; base URL from provider registry is sufficient.
    const baseUrls = this.getBaseUrls();
    return baseUrls[urlIndex] || baseUrls[0] || "https://aiapiv2.pekpik.com/v1/chat/completions";
  }

  // Select key from pool, inject Authorization header.
  buildHeaders(_credentials: any, stream = true): Record<string, string> {
    // model is set on request body before this call.
    const model = typeof this.request?.body?.model === "string" ? this.request.body.model : "smart-chat";
    const selected = pekpikProvider.selectKeyForModel(model);
    if (!selected) {
      // No key; will cause fallback to other providers.
      return {
        "Content-Type": "application/json",
      };
    }

    // Store selected key ID on request context for later reporting.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.request as any).pekpikKeyId = selected.id;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${selected.apiKey}`,
    };
    if (stream) {
      headers["Accept"] = "text/event-stream";
    }
    return headers;
  }

  // Forward model name unchanged; enable streaming flag.
  transformRequest(model: string, body: any, stream: boolean, _credentials: any): any {
    if (typeof body === "object" && body !== null) {
      body.model = model;
      body.stream = stream;
      // Pekpik expects OpenAI fields; no extra transformation needed.
    }
    return body;
  }

  // After request finishes, report result to key pool.
  async afterResponse(response: Response, _requestId: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const keyId = (this.request as any).pekpikKeyId;
    if (!keyId) return; // No key used.

    if (response.ok) {
      pekpikProvider.reportKeyResult(keyId, true);
    } else {
      const errorBody = await response.clone().text();
      pekpikProvider.reportKeyResult(keyId, false, {
        status: response.status,
        body: errorBody,
      });
    }
  }
}

// Export default for ease of import elsewhere
export default PekpikExecutor;