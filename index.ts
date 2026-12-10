import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

function apiError(data: any, status: number) {
  const { message, code } = data?.error ?? {};

  if (!message) return new Error(`DeepSeek returned HTTP ${status}.`);
  return new Error(`DeepSeek ${status}: ${message}${code && !message.includes(code) ? ` (${code})` : ""}`);
}

async function call(ctx: ExtensionToolContext, path: "search" | "fetch", body: unknown, signal?: AbortSignal) {
  const apiKey = await ctx.modelRegistry.getApiKeyForProvider("deepseek");
  if (!apiKey) throw new Error("DeepSeek is not authenticated.");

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
    if (signal?.aborted) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot reach DeepSeek: ${reason}`);
  }

  const raw = await response.text();
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    // Proxy or gateway may answer with HTML instead of the documented JSON error.
    const hint = raw.replace(/\s+/g, " ").trim().slice(0, 200);
    throw new Error(`DeepSeek returned HTTP ${response.status}${hint ? `: ${hint}` : "."}`);
  }

  if (!response.ok) throw apiError(data, response.status);
  return data;
}

function registerTools(pi: ExtensionAPI) {
  pi.registerTool({
    name: "deepseek_search",
    label: "DeepSeek Search",
    description: "Search the live web. Supports site:, lang:, after: and before: operators.",
    promptGuidelines: [
      "Check the current date before time-sensitive deepseek_search queries and use it in the query terms.",
      "Cite deepseek_search results with the original page title and URL, not an aggregator or redirect.",
    ],
    parameters: Type.Object({
      query: Type.String({ minLength: 1, maxLength: 128 }),
      count: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: 50,
          description: "Results (default 10)",
        }),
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
      if (!Array.isArray(data?.results)) throw new Error("DeepSeek search returned no results.");

      const text = data.results
        .map(
          (result: any, index: number) =>
            `${index + 1}. ${result.title}\n${result.url}\n${result.summary ?? ""}` +
            `${result.content ? `\n\n${result.content}` : ""}`,
        )
        .join("\n\n");

      return {
        content: [{ type: "text", text: text || "No results." }],
        details: {},
      };
    },
  });

  pi.registerTool({
    name: "deepseek_fetch",
    label: "DeepSeek Fetch",
    description: "Read a web page as Markdown.",
    promptGuidelines: ["Cite deepseek_fetch content with the original page URL and title."],
    parameters: Type.Object({
      url: Type.String({ minLength: 1, maxLength: 8192 }),
    }),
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
      if (typeof data?.content !== "string") throw new Error("DeepSeek fetch returned no content.");

      return { content: [{ type: "text", text: data.content }], details: {} };
    },
  });
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    if (await ctx.modelRegistry.getApiKeyForProvider("deepseek")) return registerTools(pi);

    // Without a DeepSeek key both tools always fail, so leave them unregistered.
    const message = "Skipping DeepSeek Search and Fetch: no API key. Run /login deepseek.";
    if (ctx.hasUI) ctx.ui.notify(message, "warning");
    else process.stderr.write(`deepseek-search: ${message}\n`);
  });
}
