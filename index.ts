import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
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
    promptGuidelines: [
      "When you answer using deepseek_search results, cite the original sources with their titles and URLs so the user can verify each claim.",
      "Link to the original page URL returned by deepseek_search rather than an aggregator or redirect URL.",
    ],
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 128 }),
      count: Type.Optional(
        Type.Integer({ minimum: 1, maximum: 50, description: "Results to return (default 10)" }),
      ),
      need_content: Type.Optional(Type.Boolean({ description: "Include page content" })),
    }),
    renderCall(args, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      let line = theme.fg("toolTitle", theme.bold("deepseek_search"));
      line += " " + (args.query ? theme.fg("accent", args.query) : theme.fg("toolOutput", "..."));

      const extras: string[] = [];
      if (args.count != null) extras.push(`${args.count} results`);
      if (args.need_content) extras.push("with content");
      if (extras.length > 0) line += theme.fg("dim", ` (${extras.join(", ")})`);

      text.setText(line);
      return text;
    },
    renderResult(result, { expanded }, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      const output = result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
      text.setText(expanded || context.isError ? theme.fg("toolOutput", output) : "");
      return text;
    },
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
    promptGuidelines: [
      "When you answer using content from deepseek_fetch, cite the original page URL and title for the claims you draw from it.",
    ],
    parameters: Type.Object({ url: Type.String({ minLength: 1, maxLength: 8192 }) }),
    renderCall(args, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      let line = theme.fg("toolTitle", theme.bold("deepseek_fetch"));
      line += " " + (args.url ? theme.fg("accent", args.url) : theme.fg("toolOutput", "..."));
      text.setText(line);
      return text;
    },
    renderResult(result, { expanded }, theme, context) {
      const text = (context.lastComponent as Text | undefined) ?? new Text("", 0, 0);
      const output = result.content.map((block) => (block.type === "text" ? block.text : "")).join("");
      text.setText(expanded || context.isError ? theme.fg("toolOutput", output) : "");
      return text;
    },
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const data = await call(ctx, "fetch", params, signal);
      return { content: [{ type: "text", text: data.content }], details: {} };
    },
  });
}
