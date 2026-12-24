import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MAX_ATTEMPTS = 3;
const MAX_RETRY_DELAY_MS = 2000;

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function retryDelay(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
    }
    const date = Date.parse(header);
    if (!Number.isNaN(date)) {
      return Math.min(Math.max(date - Date.now(), 0), MAX_RETRY_DELAY_MS);
    }
  }
  return Math.min(300 * 3 ** (attempt - 1), MAX_RETRY_DELAY_MS);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function apiError(data: any, status: number) {
  const { message, type, code, param } = data?.error ?? {};
  const text = typeof message === "string" ? message : "";

  if (!text) {
    return new Error(`DeepSeek returned HTTP ${status}.`);
  }
  const tags: string[] = [];
  for (const value of [code, type, param]) {
    if (typeof value === "string" && value && !text.includes(value) && !tags.includes(value)) {
      tags.push(value);
    }
  }
  return new Error(`DeepSeek returned HTTP ${status}: ${text}${tags.length > 0 ? ` (${tags.join(", ")})` : ""}`);
}

async function call(ctx: ExtensionToolContext, path: "search" | "fetch", body: unknown, signal?: AbortSignal) {
  const apiKey = await ctx.modelRegistry.getApiKeyForProvider("deepseek");
  if (!apiKey) {
    throw new Error("DeepSeek API key is missing for this session; run /login deepseek.");
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let response: Response;
    try {
      response = await fetch(`https://api.deepseek.com/v1/tools/${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`DeepSeek is unreachable: ${reason}`);
    }

    const raw = await response.text();
    if (isRetryableStatus(response.status) && attempt < MAX_ATTEMPTS) {
      await sleep(retryDelay(response, attempt), signal);
      continue;
    }

    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      // A proxy or gateway may answer with HTML instead of JSON.
      const hint = raw.replace(/\s+/g, " ").trim().slice(0, 200);
      throw new Error(`DeepSeek returned HTTP ${response.status}${hint ? `: ${hint}` : "."}`);
    }

    if (!response.ok) {
      throw apiError(data, response.status);
    }
    return data;
  }

  throw new Error("DeepSeek request failed after retrying.");
}

function checkFetchUrl(value: string): string {
  if (value.length > 8192) {
    throw new Error("Fetch URL must be at most 8192 characters.");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Fetch URL must be a valid HTTP or HTTPS URL.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new Error("Fetch URL must be a valid HTTP or HTTPS URL.");
  }
  if (url.username || url.password) {
    throw new Error("Fetch URL must not include a username or password.");
  }
  return value;
}

function resultMeta(result: any): string {
  const parts: string[] = [];
  if (result.site_name) {
    parts.push(`Site: ${result.site_name}`);
  }
  if (result.date) {
    parts.push(`Published: ${result.date}`);
  }
  if (typeof result.authority === "number" && result.authority >= 0) {
    parts.push(`Authority: ${result.authority}/4`);
  }
  if (typeof result.rerank_score === "number") {
    parts.push(`Relevance: ${result.rerank_score.toFixed(2)}/3`);
  }
  return parts.length > 0 ? `\n${parts.join(" | ")}` : "";
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "deepseek_search",
    label: "DeepSeek Search",
    description:
      "Search the live web and return ranked results. Supports site:, -site:, lang:, after:, before:, quoted phrases, and exclusions.",
    promptSnippet: "Search the live web",
    promptGuidelines: [
      "Use deepseek_search for web searches.",
      "When citing a deepseek_search result, include its original page title and URL.",
    ],
    parameters: Type.Object({
      query: Type.String({
        minLength: 1,
        maxLength: 10000,
        pattern: "\\S",
        description: "Web search query",
      }),
      count: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: 50,
          description: "Number of results to return (default: 10)",
        }),
      ),
      ori_question: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 10000 }), Type.Null()], {
          description: "Original user question, used to improve query understanding",
        }),
      ),
      localization: Type.Optional(Type.String({ description: "IP address used to localize search results" })),
      need_content: Type.Optional(Type.Boolean({ description: "Include page content in results (default: false)" })),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      if (params.query.trim() === "") {
        throw new Error("Search query cannot be all whitespace.");
      }
      const data = await call(ctx, "search", params, signal);
      if (!Array.isArray(data?.results)) {
        throw new Error("DeepSeek returned no results list.");
      }

      const text = data.results
        .map(
          (result: any, index: number) =>
            `${index + 1}. ${result.title}\n${result.url}${resultMeta(result)}\n${result.summary || result.snippet || ""}` +
            `${result.content ? `\n\n${result.content}` : ""}`,
        )
        .join("\n\n");

      return {
        content: [{ type: "text", text: text || "No results found." }],
        details: {},
      };
    },
  });

  pi.registerTool({
    name: "deepseek_fetch",
    label: "DeepSeek Fetch",
    description: "Fetch a web page and return its title and content as Markdown.",
    promptSnippet: "Fetch a web page as Markdown",
    promptGuidelines: [
      "Use deepseek_fetch to read a web page as Markdown.",
      "When citing a page fetched with deepseek_fetch, include its original URL and title.",
    ],
    parameters: Type.Object({
      url: Type.String({
        minLength: 1,
        maxLength: 8192,
        description: "HTTP or HTTPS URL to fetch, without a username or password",
      }),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const url = checkFetchUrl(params.url);
      const data = await call(ctx, "fetch", { url }, signal);
      if (typeof data?.content !== "string") {
        throw new Error("DeepSeek returned no page content.");
      }

      const title = typeof data.title === "string" ? data.title : "";
      const header = `${title ? `Title: ${title}\n` : ""}URL: ${url}`;
      return { content: [{ type: "text", text: `${header}\n\n${data.content}` }], details: {} };
    },
  });
}
