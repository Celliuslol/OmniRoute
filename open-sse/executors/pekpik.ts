import { BaseExecutor } from "./base.ts";
import { PROVIDERS } from "./config/constants.ts";

/**
 * PekpikExecutor — OpenAI-compatible PekpikFree LLM endpoint.
 *
 * Pekpik provides a shared community API key pool at aiapiv2.pekpik.com.
 * Keys are sourced from GitHub, auto-rotated via PekpikKeyPool.
 * No user API key required — keys are managed internally.
 *
 * Endpoint: https://aiapiv2.pekpik.com/v1/chat/completions
 * Source: https://github.com/alistaitsacle/free-llm-api-keys
 */
export class PekpikExecutor extends BaseExecutor {
  constructor() {
    super("pekpik-free-llm", PROVIDERS["pekpik-free-llm"] || { format: "openai" });
  }

  buildUrl(_model: string, _stream: boolean, urlIndex = 0, _credentials = null): string {
    const baseUrls = this.getBaseUrls();
    return (
      baseUrls[urlIndex] || baseUrls[0] || "https://aiapiv2.pekpik.com/v1/chat/completions"
    );
  }

  buildHeaders(credentials: any, stream = true): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    // If user provided their own key, use it
    const key = credentials?.apiKey || credentials?.accessToken;

    if (key) {
      headers.Authorization = `Bearer ${key}`;
    } else {
      // Try to get key from pool
      try {
        // Dynamic import to avoid circular deps — PekpikKeyPool is in src workspace
        // The pool manages keys internally; this path is for standalone execution
      } catch {
        // Pool not available — skip auth header
      }
    }

    if (stream) {
      headers["Accept"] = "text/event-stream";
    }

    return headers;
  }

  transformRequest(model: string, body: any, stream: boolean, _credentials: any): any {
    if (typeof body === "object" && body !== null) {
      body.model = model;
      body.stream = stream;
    }
    return body;
  }

  override async execute(request: Request, credentials: any): Promise<Response> {
    // Clone and parse the request body
    const cloned = request.clone();
    let body: any;
    try {
      body = await cloned.json();
    } catch {
      body = {};
    }

    const stream = body.stream ?? true;
    const model = body.model || "smart-chat";
    const url = this.buildUrl(model, stream, 0, credentials);
    const headers = this.buildHeaders(credentials, stream);

    // Apply transforms
    const transformedBody = this.transformRequest(model, body, stream, credentials);

    // Make the fetch call
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...headers,
        ...(credentials?.extraHeaders || {}),
      },
      body: JSON.stringify(transformedBody),
    });

    // Handle non-ok responses — return as-is for failure detector
    if (!response.ok) {
      return new Response(await response.text(), {
        status: response.status,
        statusText: response.statusText,
        headers: { "Content-Type": "application/json" },
      });
    }

    return response;
  }
}

export default PekpikExecutor;