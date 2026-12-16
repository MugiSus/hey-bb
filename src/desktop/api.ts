import { companionStates, type Companion, type Phase } from "../protocol";

export const api = "/api/v1/plugins/hey-bb/http";
export const setupChannel = "hey-bb:setup";

export function post(path: string, body: object, signal: AbortSignal = AbortSignal.timeout(5_000)) {
  return fetch(api + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

// Only the window holding the microphone lock answers setup requests.
export function reportListener(hostId: string, controller: AbortController, retry: () => void) {
  const channel = new BroadcastChannel(setupChannel);
  let phase: Phase = "starting";
  const announce = () => channel.postMessage({ phase });
  channel.onmessage = ({ data }) => {
    if (data === "query") announce();
    if (data === "retry") retry();
  };
  function heartbeat() {
    void post("/listener", { hostId, phase }).then(response => {
      if (response.status === 409) controller.abort();
    }).catch(() => { /* retry on the next heartbeat */ });
  }
  const timer = window.setInterval(heartbeat, 20_000);
  controller.signal.addEventListener("abort", () => {
    window.clearInterval(timer);
    channel.close();
  }, { once: true });
  return (next: Phase) => {
    if (controller.signal.aborted) return;
    phase = next;
    heartbeat();
    announce();
  };
}

export async function checkHandsfree(signal?: AbortSignal): Promise<Companion> {
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch(api + "/companion", {
    cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const state: unknown = response.ok ? (await response.json())?.state : undefined;
  const companion = companionStates.find(value => value === state);
  if (!companion) throw new Error("Could not check Handsfree. Check that v0.1.6 is running.");
  return companion;
}

// Handsfree may still be activating when BB opens after a restart.
export async function handsfreeReady(signal: AbortSignal) {
  let state = await checkHandsfree(signal);
  for (const delay of [1_000, 3_000, 6_000]) {
    if (state !== "unavailable") break;
    signal.throwIfAborted();
    const wait = AbortSignal.any([signal, AbortSignal.timeout(delay)]);
    await new Promise(resolve => wait.addEventListener("abort", resolve, { once: true }));
    signal.throwIfAborted();
    state = await checkHandsfree(signal);
  }
  return state === "ready";
}
