import Anthropic from "@anthropic-ai/sdk";
import { money, qtyUnit, type InvoiceKind, type InvoiceLine } from "./invoice-read.ts";

/**
 * The AI reader: a photo or PDF of an invoice is sent to Anthropic or OpenAI
 * with the company's own API key, and the lines come back as JSON. Only used
 * when an admin saved a key and a person chose this reader for a file.
 * INVOICE_AI_BASE points both at a stand-in server (tests only).
 */
export const AI_PROVIDERS = {
  anthropic: { name: "Anthropic (Claude)", model: "claude-opus-5-5", pdf: true },
  openai: { name: "OpenAI", model: "gpt-4o", pdf: false },
} as const;
export type AiProvider = keyof typeof AI_PROVIDERS;
export interface AiConfig {
  provider: AiProvider;
  model: string;
  key: string;
}

const PROMPT =
  "This is a supplier invoice or delivery note for a restaurant kitchen. List its product lines: the article number as printed (or empty), the product as printed, the quantity (or null), the unit the quantity is counted in (kg, g, l, ml, each, box, ... or empty), the price per unit as printed (excluding VAT when both are shown) and the line total (or null). Leave out totals, VAT, discounts, shipping and addresses. Also give the supplier's name, the invoice date as YYYY-MM-DD and the invoice number, each empty when not printed. Use plain numbers with a dot as decimal separator.";
const PROMPT_JSON = `${PROMPT} Return ONLY JSON, no commentary: {"vendor":"","date":"","number":"","lines":[{"sku":"","description":"","quantity":null,"unit":"","unitPrice":0,"total":null}]}`;

const nullableNumber = { anyOf: [{ type: "number" }, { type: "null" }] };
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["vendor", "date", "number", "lines"],
  properties: {
    vendor: { type: "string" },
    date: { type: "string" },
    number: { type: "string" },
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sku", "description", "quantity", "unit", "unitPrice", "total"],
        properties: {
          sku: { type: "string" },
          description: { type: "string" },
          quantity: nullableNumber,
          unit: { type: "string" },
          unitPrice: { type: "number" },
          total: nullableNumber,
        },
      },
    },
  },
};

const clean = (s: unknown, max: number) =>
  String(s == null ? "" : s)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const base = () => process.env.INVOICE_AI_BASE?.trim() || "";

export interface AiRead {
  lines: InvoiceLine[];
  vendor: string;
  date: string;
  number: string;
}

/** The model's JSON as invoice lines; anything that isn't a product line with a price is left out. */
export function linesFromAi(text: string): AiRead {
  const m = /\{[\s\S]*\}/.exec(text);
  let j: { vendor?: unknown; date?: unknown; number?: unknown; lines?: unknown };
  try {
    j = JSON.parse(m ? m[0] : text);
  } catch {
    throw new Error("The AI service didn't return readable data. Try again or use another reader.");
  }
  const num = (v: unknown) => (v == null || v === "" ? null : typeof v === "number" ? (Number.isFinite(v) ? v : null) : money(String(v)));
  const lines = (Array.isArray(j.lines) ? j.lines.slice(0, 400) : [])
    .map((l: Record<string, unknown>) => {
      const line: InvoiceLine = {
        raw: clean(JSON.stringify(l), 300),
        description: clean(l?.description, 200),
        sku: clean(l?.sku, 60),
        qty: num(l?.quantity),
        qtyUnit: l?.unit ? qtyUnit(String(l.unit)) : null,
        unitPrice: num(l?.unitPrice) ?? 0,
        total: num(l?.total),
      };
      if (!(line.unitPrice > 0) && line.total != null && line.qty) line.unitPrice = r4(line.total / line.qty);
      return line;
    })
    .filter((l) => l.description && l.unitPrice > 0);
  return {
    lines,
    vendor: clean(j.vendor, 80),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(j.date ?? "")) ? String(j.date) : "",
    number: clean(j.number, 40),
  };
}

export const anthropicClient = (cfg: AiConfig, timeout: number) =>
  new Anthropic({ apiKey: cfg.key, ...(base() ? { baseURL: base() } : {}), maxRetries: 1, timeout });

/**
 * The one request the reader makes, so the key test asks for exactly what a
 * reading will ask for (model, fallbacks, answer as JSON) and only the file differs.
 */
export function askAnthropic(
  cfg: AiConfig,
  content: Anthropic.Beta.BetaContentBlockParam[],
  maxTokens: number,
  timeout: number,
  schema: Record<string, unknown> = SCHEMA,
) {
  return anthropicClient(cfg, timeout).beta.messages.create({
    model: cfg.model || AI_PROVIDERS.anthropic.model,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { format: { type: "json_schema", schema } },
    messages: [{ role: "user", content }],
  });
}

/** What went wrong, in words for the person; never the key. */
export function anthropicError(e: unknown, cfg: AiConfig): Error {
  const model = cfg.model || AI_PROVIDERS.anthropic.model;
  if (e instanceof Anthropic.AuthenticationError)
    return new Error("Anthropic refused the API key. Check that it was copied whole and has not been deleted or switched off.", {
      cause: e,
    });
  if (e instanceof Anthropic.PermissionDeniedError)
    return new Error(`Anthropic refused the API key for this request: ${clean(e.message, 200)}`, { cause: e });
  if (e instanceof Anthropic.NotFoundError)
    return new Error(`Anthropic doesn't know the model "${model}". Leave the model empty to use ${AI_PROVIDERS.anthropic.model}.`, {
      cause: e,
    });
  if (e instanceof Anthropic.RateLimitError)
    return new Error("Anthropic says there have been too many requests. Try again in a minute.", { cause: e });
  if (e instanceof Anthropic.APIConnectionError)
    return new Error("This server couldn't reach Anthropic (api.anthropic.com). Check that the server can get out to the internet.", {
      cause: e,
    });
  if (e instanceof Anthropic.APIError)
    return new Error(`Anthropic answered HTTP ${e.status ?? "error"}: ${clean(e.message, 200)}`, { cause: e });
  return e instanceof Error ? e : new Error(String(e));
}

async function readWithAnthropic(cfg: AiConfig, bytes: Buffer, file: { kind: InvoiceKind; mime: string }): Promise<string> {
  const data = bytes.toString("base64");
  const block =
    file.kind === "pdf"
      ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data } }
      : {
          type: "image" as const,
          source: { type: "base64" as const, media_type: file.mime as "image/jpeg" | "image/png" | "image/webp", data },
        };
  let res;
  try {
    res = await askAnthropic(cfg, [block, { type: "text", text: PROMPT }], 16000, 120_000);
  } catch (e) {
    throw anthropicError(e, cfg);
  }
  if (res.stop_reason === "refusal") throw new Error("Anthropic declined to read this file. Try another reader.");
  if (res.stop_reason === "max_tokens") throw new Error("The invoice has too many lines for one reading. Split it into smaller files.");
  return res.content.map((c) => (c.type === "text" ? c.text : "")).join("");
}

async function readWithOpenAi(cfg: AiConfig, bytes: Buffer, file: { kind: InvoiceKind; mime: string }): Promise<string> {
  if (file.kind === "pdf") throw new Error("OpenAI can only read pictures here. Use a photo of the invoice, or choose Anthropic for PDFs.");
  const url = `${base() || "https://api.openai.com"}/v1/chat/completions`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({
      model: cfg.model || AI_PROVIDERS.openai.model,
      max_tokens: 8000,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: PROMPT_JSON },
            { type: "image_url", image_url: { url: `data:${file.mime};base64,${bytes.toString("base64")}` } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(120_000),
    redirect: "error",
  });
  const text = await res.text();
  let json: { choices?: { message?: { content?: string } }[]; error?: { message?: string } } | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (res.status === 401 || res.status === 403) throw new Error("OpenAI refused the API key.");
  if (res.status !== 200 || !json) throw new Error(`OpenAI answered HTTP ${res.status}: ${clean(json?.error?.message ?? text, 200)}`);
  return json.choices?.[0]?.message?.content ?? "";
}

export async function readWithAi(cfg: AiConfig, bytes: Buffer, file: { kind: InvoiceKind; mime: string }): Promise<AiRead> {
  if (!AI_PROVIDERS[cfg.provider]) throw new Error("Choose an AI provider in the invoice reader settings.");
  if (!cfg.key) throw new Error(`No API key is saved for ${AI_PROVIDERS[cfg.provider].name}.`);
  const text = cfg.provider === "anthropic" ? await readWithAnthropic(cfg, bytes, file) : await readWithOpenAi(cfg, bytes, file);
  return linesFromAi(text);
}

export interface AiTest {
  ok: boolean;
  ms: number;
  provider: AiProvider;
  model: string;
  error?: string;
}

/**
 * Tries the key before a person relies on it. Anthropic gets one very short
 * question, shaped like a reading without the file, so a key without credit or
 * a model the key may not use fails here and not on the first invoice. OpenAI
 * is asked whether the key may use the model, which costs nothing.
 */
export async function testAiKey(cfg: AiConfig): Promise<AiTest> {
  if (!AI_PROVIDERS[cfg.provider]) throw new Error("Choose an AI provider in the invoice reader settings.");
  const model = cfg.model || AI_PROVIDERS[cfg.provider].model;
  const t0 = Date.now();
  const answer = (error?: string): AiTest => ({
    ok: !error,
    ms: Date.now() - t0,
    provider: cfg.provider,
    model,
    ...(error ? { error: clean(error, 300) } : {}),
  });
  try {
    if (cfg.provider === "anthropic") {
      try {
        await askAnthropic(cfg, [{ type: "text", text: "This is a connection test with no invoice. Answer with no lines." }], 64, 30_000);
      } catch (e) {
        throw anthropicError(e, cfg);
      }
      return answer();
    }
    const res = await fetch(`${base() || "https://api.openai.com"}/v1/models/${encodeURIComponent(model)}`, {
      headers: { Authorization: `Bearer ${cfg.key}` },
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    }).catch(() => {
      throw new Error("This server couldn't reach OpenAI (api.openai.com). Check that the server can get out to the internet.");
    });
    const text = await res.text();
    if (res.status === 401 || res.status === 403)
      throw new Error("OpenAI refused the API key. Check that it was copied whole and has not been deleted.");
    if (res.status === 404) throw new Error(`OpenAI doesn't know the model "${model}", or this key may not use it.`);
    if (res.status !== 200) throw new Error(`OpenAI answered HTTP ${res.status}: ${clean(text, 200)}`);
    return answer();
  } catch (e) {
    return answer(String((e as Error)?.message ?? e));
  }
}
