import { startupMs, type Activity, type StopReason, type Wake } from "../protocol";
import { isSpokenFarewell } from "./farewell";

type SessionEvent = {
  type: string;
  response_id?: string;
  item_id?: string;
  transcript?: string;
  response?: {
    id?: string;
    status?: string;
    output?: { type: string; content?: { type: string }[] }[];
  };
  session?: {
    type?: string;
    audio?: {
      input?: {
        turn_detection?: { type: string; silence_duration_ms?: number } | null;
      };
    };
  };
  error?: { event_id?: string };
};

type StartOptions = Pick<Wake, "speechPauseMs" | "idleTimeoutMs" | "confirmFarewell"> & {
  report: (event: Activity) => void;
};

function readEvent(message: MessageEvent): SessionEvent | undefined {
  if (typeof message.data !== "string") return;
  try {
    const event = JSON.parse(message.data);
    if (event && typeof event.type === "string") return event;
  } catch {
    return;
  }
}

function speechPause(channel: RTCDataChannel, options: StartOptions, signal: AbortSignal) {
  const updateId = crypto.randomUUID();
  let sent = false;
  let complete = false;
  const timeout = window.setTimeout(() => finish(false), startupMs);
  signal.addEventListener("abort", () => window.clearTimeout(timeout), { once: true });
  function finish(applied: boolean) {
    complete = true;
    window.clearTimeout(timeout);
    options.report(applied ? "speech-pause-applied" : "speech-pause-unavailable");
  }
  return (event: SessionEvent) => {
    if (complete) return;
    const detection = event.session?.audio?.input?.turn_detection;
    if (event.type === "session.created" && event.session?.type === "realtime" &&
        detection?.type === "server_vad" && !sent) {
      sent = true;
      channel.send(JSON.stringify({
        event_id: updateId, type: "session.update", session: {
          type: "realtime",
          audio: { input: { turn_detection: { ...detection, silence_duration_ms: options.speechPauseMs } } },
        },
      }));
    } else if (sent && event.type === "session.updated" && detection?.silence_duration_ms === options.speechPauseMs) {
      finish(true);
    } else if (event.type === "error" && event.error?.event_id === updateId) {
      finish(false);
    }
  };
}

function watchConversation(channel: RTCDataChannel, options: StartOptions, signal: AbortSignal) {
  type IdleReason = Exclude<StopReason, "spoken-farewell">;
  const configurePause = speechPause(channel, options, signal);
  let currentItem: string | undefined;
  let answered = false;
  let silence: { reason: IdleReason; deadline: number } | undefined;
  let userTurn = 0;
  let userSpeaking = false;
  let response: { id: string; turn: number } | undefined;
  let playingId: string | undefined;
  let drainedId: string | undefined;
  let finalAudioId: string | undefined;

  function startSilence(reason: IdleReason) {
    silence = { reason, deadline: performance.now() + options.idleTimeoutMs };
  }

  let farewellDetected = false;

  function finishReply() {
    finalAudioId = undefined;
    startSilence("follow-up-silence");
    options.report("reply-finished");
  }

  channel.addEventListener("open", () => {
    if (!userTurn) startSilence("initial-silence");
  }, { once: true, signal });

  channel.addEventListener("message", message => {
    const event = readEvent(message);
    if (!event) return;

    configurePause(event);
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        if (silence?.reason === "follow-up-silence") options.report("follow-up-detected");
        userSpeaking = true;
        currentItem = event.item_id;
        answered = false;
        silence = undefined;
        finalAudioId = undefined;
        userTurn += 1;
        break;
      case "input_audio_buffer.speech_stopped":
        if (!event.item_id || !currentItem || event.item_id === currentItem) userSpeaking = false;
        break;
      case "conversation.item.input_audio_transcription.completed":
        // Transcription can arrive after playback or after a newer turn.
        if (!options.confirmFarewell || answered || !currentItem || event.item_id !== currentItem ||
            typeof event.transcript !== "string") break;
        answered = true;
        if (isSpokenFarewell(event.transcript)) farewellDetected = true;
        break;
      case "response.created":
        response = event.response?.id && !userSpeaking ? { id: event.response.id, turn: userTurn } : undefined;
        finalAudioId = undefined;
        if (silence?.reason === "follow-up-silence") silence = undefined;
        break;
      case "output_audio_buffer.started":
        playingId = event.response_id;
        break;
      case "response.done": {
        const done = event.response;
        if (!done?.id || done.id !== response?.id || !userTurn ||
            userTurn !== response.turn || userSpeaking || done.status !== "completed") break;
        const output = done.output ?? [];
        if (output.some(item => item.type === "function_call")) break;
        const message = output.find(item => item.type === "message");
        if (!message) break;
        const hasAudio = playingId === done.id || message.content?.some(
          part => part.type === "output_audio" || part.type === "audio",
        );
        if (hasAudio && drainedId !== done.id) finalAudioId = done.id;
        else finishReply();
        break;
      }
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        if (!event.response_id) break;
        drainedId = event.response_id;
        if (playingId === drainedId) playingId = undefined;
        if (!userSpeaking && finalAudioId === drainedId) finishReply();
        else if (!userTurn && silence) startSilence("initial-silence");
        break;
    }
  }, { signal });

  return (): StopReason | undefined => {
    if (farewellDetected) return "spoken-farewell";
    if (!userSpeaking && !playingId && silence && performance.now() >= silence.deadline) return silence.reason;
  };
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
