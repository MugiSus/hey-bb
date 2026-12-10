type SessionEvent = {
  type: string;
  response_id?: string;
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

type IdleReason = "initial-silence" | "follow-up-silence";

type StartOptions = {
  speechPauseMs: number;
  idleTimeoutMs: number;
  onReady: () => Promise<void>;
  onSpeechPause: (applied: boolean) => void;
  onReplyFinished: () => void;
  onFollowUp: () => void;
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

function setSpeechPause(channel: RTCDataChannel, milliseconds: number, report: (applied: boolean) => void) {
  const listeners = new AbortController();
  const updateId = crypto.randomUUID();
  const timer = window.setTimeout(() => finish(false), 15_000);
  let updateSent = false;

  function finish(applied: boolean) {
    window.clearTimeout(timer);
    listeners.abort();
    report(applied);
  }

  channel.addEventListener("close", () => {
    window.clearTimeout(timer);
    listeners.abort();
  }, { signal: listeners.signal });

  channel.addEventListener("message", message => {
    const event = readEvent(message);
    if (!event) return;

    const detection = event.session?.audio?.input?.turn_detection;
    if (event.type === "session.created" && event.session?.type === "realtime" &&
        detection?.type === "server_vad" && !updateSent) {
      updateSent = true;
      channel.send(JSON.stringify({
        event_id: updateId,
        type: "session.update",
        session: {
          type: "realtime",
          audio: { input: { turn_detection: { ...detection, silence_duration_ms: milliseconds } } },
        },
      }));
    } else if (updateSent && event.type === "session.updated" && detection?.silence_duration_ms === milliseconds) {
      finish(true);
    } else if (event.type === "error" && event.error?.event_id === updateId) {
      finish(false);
    }
  }, { signal: listeners.signal });
}

function watchConversation(channel: RTCDataChannel, options: StartOptions, signal: AbortSignal) {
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

  function finishReply() {
    finalAudioId = undefined;
    startSilence("follow-up-silence");
    options.onReplyFinished();
  }

  channel.addEventListener("open", () => {
    void options.onReady().finally(() => {
      if (!signal.aborted && channel.readyState === "open" && !userTurn) {
        startSilence("initial-silence");
      }
    });
  }, { once: true, signal });

  channel.addEventListener("message", message => {
    const event = readEvent(message);
    if (!event) return;

    switch (event.type) {
      case "input_audio_buffer.speech_started":
        if (silence?.reason === "follow-up-silence") options.onFollowUp();
        silence = undefined;
        finalAudioId = undefined;
        userSpeaking = true;
        userTurn += 1;
        break;
      case "input_audio_buffer.speech_stopped":
        userSpeaking = false;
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

  return () => {
    if (!userSpeaking && !playingId && silence && performance.now() >= silence.deadline) return silence.reason;
  };
}

export function startHandsfree(button: HTMLButtonElement, options: StartOptions) {
  // Handsfree 0.1.6 owns its Realtime channel and creates it after acquiring
  // the microphone. Attach to the channel opened by this activation.
  const prototype = RTCPeerConnection.prototype;
  const create = prototype.createDataChannel;
  const timer = window.setTimeout(restore, 15_000);
  const listeners = new AbortController();
  let idleReason: () => IdleReason | undefined = () => undefined;

  function restore() {
    window.clearTimeout(timer);
    if (prototype.createDataChannel === intercept) prototype.createDataChannel = create;
  }

  function intercept(this: RTCPeerConnection, label: string, channelOptions?: RTCDataChannelInit) {
    const channel = create.call(this, label, channelOptions);
    if (label === "oai-events") {
      restore();
      idleReason = watchConversation(channel, options, listeners.signal);
      setSpeechPause(channel, options.speechPauseMs, options.onSpeechPause);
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
    idleReason: () => idleReason(),
    dispose() {
      restore();
      listeners.abort();
    },
  };
}
