import { startupMs, type Activity, type StopReason, type Wake } from "../protocol";
import { trackConversation, type ConversationEvent } from "./conversation";
import { hangupTool } from "./farewell";

type Session = {
  type?: string;
  tools?: { name?: string }[];
  audio?: { input?: { turn_detection?: { type: string; silence_duration_ms?: number } | null } };
};
type SessionEvent =
  | { type: "session.created" | "session.updated"; session?: Session }
  | { type: "error"; error?: { event_id?: string } };
type RealtimeEvent = SessionEvent | ConversationEvent |
  { type: "response.function_call_arguments.done"; name?: string; call_id?: string };
type StartOptions = Omit<Wake, "id" | "hostId"> & { report: (event: Activity) => void };

function readEvent({ data }: MessageEvent<unknown>): RealtimeEvent | undefined {
  if (typeof data !== "string") return;
  try {
    const event = JSON.parse(data);
    return typeof event?.type === "string" ? event : undefined;
  } catch {
    return;
  }
}

// Keep updates separate so rejecting a custom prompt or tool cannot prevent
// the speech pause from being applied, and vice versa.
function configureSession(channel: RTCDataChannel, options: StartOptions, signal: AbortSignal) {
  let promptId: string | undefined;
  let toolId: string | undefined;
  // undefined until sent, then an event ID, then null after a result or timeout.
  let pauseId: string | null | undefined;
  const timeout = window.setTimeout(() => finishPause(false), startupMs);
  signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });

  function update(settings: Session & { instructions?: string }) {
    const event_id = crypto.randomUUID();
    channel.send(JSON.stringify({ type: "session.update", event_id, session: { type: "realtime", ...settings } }));
    return event_id;
  }

  function finishPause(applied: boolean) {
    window.clearTimeout(timeout);
    pauseId = null;
    options.report(applied ? "speech-pause-applied" : "speech-pause-unavailable");
  }

  return (event: SessionEvent) => {
    if (event.type === "error") {
      const id = event.error?.event_id;
      if (!id) return;
      if (id === promptId) console.warn("Hey BB: custom prompt update was rejected");
      if (id === toolId) {
        options.report("farewell-unavailable");
        toolId = undefined;
      }
      if (id === pauseId) finishPause(false);
      return;
    }
    const session = event.session;
    const detection = session?.audio?.input?.turn_detection;
    if (event.type === "session.created" && session?.type === "realtime") {
      if (options.instructions) promptId = update({ instructions: options.instructions });
      if (options.confirmFarewell && Array.isArray(session.tools)) {
        toolId = update({ tools: [...session.tools, hangupTool] });
      }
      if (detection?.type === "server_vad" && pauseId === undefined) {
        const turn_detection = { ...detection, silence_duration_ms: options.speechPauseMs };
        pauseId = update({ audio: { input: { turn_detection } } });
      }
    } else if (event.type === "session.updated") {
      if (pauseId && detection?.silence_duration_ms === options.speechPauseMs) finishPause(true);
      if (toolId && session?.tools?.some(tool => tool.name === hangupTool.name)) {
        options.report("farewell-enabled");
        toolId = undefined;
      }
    }
  };
}

function watchConversation(channel: RTCDataChannel, options: StartOptions, signal: AbortSignal) {
  const configure = configureSession(channel, options, signal);
  const conversation = trackConversation(options);
  channel.addEventListener("open", conversation.open, { once: true, signal });
  channel.addEventListener("message", message => {
    const event = readEvent(message);
    if (!event) return;
    switch (event.type) {
      case "session.created":
      case "session.updated":
      case "error":
        return configure(event);
      case "response.function_call_arguments.done":
        if (!options.confirmFarewell || event.name !== hangupTool.name || !event.call_id) return;
        // Handsfree handles every other tool. Acknowledge ours without asking for another reply.
        message.stopImmediatePropagation();
        channel.send(JSON.stringify({
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: event.call_id, output: "Received." },
        }));
        return;
      default:
        conversation.handle(event);
    }
  }, { capture: true, signal });
  return conversation.stopReason;
}

export function startHandsfree(button: HTMLButtonElement, options: StartOptions) {
  // Handsfree 0.1.6 owns its Realtime channel and creates it after acquiring
  // the microphone. Attach to the channel opened by this activation.
  const prototype = RTCPeerConnection.prototype;
  const create = prototype.createDataChannel;
  const timer = window.setTimeout(restore, startupMs);
  const listeners = new AbortController();
  let stopReason: () => StopReason | undefined = () => undefined;
  let attached: RTCDataChannel | undefined;

  function restore() {
    window.clearTimeout(timer);
    if (prototype.createDataChannel === intercept) prototype.createDataChannel = create;
  }

  function intercept(this: RTCPeerConnection, label: string, channelOptions?: RTCDataChannelInit) {
    const channel = create.call(this, label, channelOptions);
    if (label === "oai-events") {
      restore();
      attached = channel;
      stopReason = watchConversation(channel, options, listeners.signal);
      channel.addEventListener("close", () => listeners.abort(), { once: true, signal: listeners.signal });
    }
    return channel;
  }

  prototype.createDataChannel = intercept;
  try {
    button.click();
  } catch (error) {
    restore();
    listeners.abort();
    throw error;
  }
  return {
    stopReason: () => attached?.readyState === "open" ? stopReason() : undefined,
    get channelState() { return attached?.readyState; },
    dispose() {
      restore();
      listeners.abort();
    },
  };
}
