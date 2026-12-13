export const hangupTool = {
  type: "function",
  name: "wake_bb_end_current_call",
  description: "End this voice call when the latest speaker clearly intends to leave now. Use the preceding conversation to interpret the whole turn, including informal, repeated or indirect farewells in any language. Never use for examples, quoted speech, roleplay, questions about hangup, thanks alone, or a request that still needs an answer. If unsure, continue the conversation.",
  parameters: {
    type: "object",
    properties: { certainty: { type: "string", enum: ["clear", "uncertain"] } },
    required: ["certainty"], additionalProperties: false,
  },
};

export function clearEndIntent(args?: string) {
  try { return JSON.parse(args ?? "")?.certainty === "clear"; }
  catch { return false; }
}
