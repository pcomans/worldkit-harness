// USD per million tokens from the Gateway listing. Provider bills can vary.
const DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash";
const models = new Map([
  [DEFAULT_MODEL, { tag: "deepseek-v4.1-flash", prices: {
    input: 0.30, output: 1.20, cache_read: 0.007,
    source: "ai-gateway.vercel.sh/v1/models 2026-12-13, deepseek/deepseek-v4.1-flash, varies by provider",
  } }],
  ["moonshotai/kimi-k3.1-pro", { tag: "kimi", prices: {
    input: 2, output: 10, cache_read: 0.2,
    source: "ai-gateway.vercel.sh/v1/models 2026-12-10, moonshotai/kimi-k3.1-pro, varies by provider",
  } }],
]);

// The tag determines which completed runs can be resumed.
export function lookModel(model = DEFAULT_MODEL, tag) {
  const entry = models.get(model);
  return { model, tag: tag ?? entry?.tag, prices: entry?.prices };
}
