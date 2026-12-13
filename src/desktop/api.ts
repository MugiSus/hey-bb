import type { Phase } from "../protocol";

export const api = "/api/v1/plugins/wake-bb/http";
export const setupChannel = "wake-bb:setup";

export function post(path: string, body: object, signal: AbortSignal = AbortSignal.timeout(5_000)) {
  return fetch(api + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export async function reportPhase(hostId: string, phase: Phase) {
  const response = await post("/listener", { hostId, phase });
  return response.status;
}
