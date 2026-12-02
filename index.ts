import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

async function call(
  ctx: ExtensionToolContext,
  path: "search" | "fetch",
  body: unknown,
  signal?: AbortSignal,
) {
  const apiKey = await ctx.modelRegistry.getApiKeyForProvider("deepseek");
  if (!apiKey) throw new Error("DeepSeek is not authenticated.");

  const response = await fetch(`https://api.deepseek.com/v1/tools/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });

  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? `HTTP ${response.status}`);
  return data;
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "deepseek_search",
    description:
      "Search the live web with the DeepSeek API. Supports site:, lang:, after: and before: query operators.",
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 128 }),
      count: Type.Optional(
        Type.Integer({ minimum: 1, maximum: 50, description: "Results to return (default 10)" }),
      ),
      need_content: Type.Optional(Type.Boolean({ description: "Include page content" })),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const data = await call(ctx, "search", params, signal);
      const text = (data.results ?? [])
        .map(
          (result: any, index: number) =>
            `${index + 1}. ${result.title}\n${result.url}\n${result.summary || result.snippet || ""}` +
            `${result.content ? `\n\n${result.content}` : ""}`,
        )
        .join("\n\n");

      return { content: [{ type: "text", text: text || "No results." }], details: {} };
    },
  });

  pi.registerTool({
    name: "deepseek_fetch",
    description: "Read a web page as Markdown with the DeepSeek API.",
    parameters: Type.Object({ url: Type.String({ minLength: 1, maxLength: 8192 }) }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const data = await call(ctx, "fetch", params, signal);
      return { content: [{ type: "text", text: data.content }], details: {} };
    },
  });
}
