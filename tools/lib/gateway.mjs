// The two photo writers share one transport and one definition of a billed reply.
export async function chatCompletion({ body, model, key, fetchImpl = fetch }) {
  if (!key) throw Error("AI_GATEWAY_API_KEY is not set");
  const response = await fetchImpl("https://ai-gateway.vercel.sh/v1/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(240000),
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body,
  });
  if (!response.ok) throw Error("Gateway HTTP " + response.status);
  const reply = await response.json();
  const billed = reply.provider_metadata?.gateway?.cost ?? reply.usage?.cost;
  const cost = Number(billed);
  if (
    reply.model !== model ||
    (typeof billed !== "number" && !(typeof billed === "string" && billed.trim())) ||
    !Number.isFinite(cost) ||
    cost < 0 ||
    !reply.usage?.prompt_tokens ||
    !reply.usage.completion_tokens
  )
    throw Error("Invalid Gateway model, cost or usage");
  // Preserve the billed receipt even if the provider omitted its answer.
  const choice = Array.isArray(reply.choices) ? reply.choices[0] : null;
  return {
    model, id: reply.id, cost, usage: reply.usage,
    finish: choice?.finish_reason, content: choice?.message?.content,
  };
}
