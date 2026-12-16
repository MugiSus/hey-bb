import type { Activity, StopReason, Wake } from "../protocol";
import { clearEndIntent, hangupTool } from "./farewell";

type Output = { type: string; name?: string; arguments?: string; content?: { type: string }[] };
export type ConversationEvent =
  | { type: "input_audio_buffer.speech_started" | "input_audio_buffer.speech_stopped"; item_id?: string }
  | { type: "output_audio_buffer.started" | "output_audio_buffer.stopped" | "output_audio_buffer.cleared"; response_id?: string }
  | { type: "response.created" | "response.done"; response?: { id?: string; status?: string; output?: Output[] } };

type Options = Pick<Wake, "idleTimeoutMs" | "confirmFarewell"> & { report: (event: Activity) => void };

// Track just the latest turn. Starting to speak invalidates any pending
// hangup and any late completion or playback events from the previous reply.
export function trackConversation({ idleTimeoutMs, confirmFarewell, report }: Options) {
  let turn: { itemId: string | undefined; speaking: boolean } | undefined;
  let reply: { id: string; state: "generating" | "drained" | "waiting-for-audio" } | undefined;
  let playingId: string | undefined;
  let deadline: number | undefined;
  let farewell = false;

  function waitForSpeech() {
    deadline = performance.now() + idleTimeoutMs;
  }

  function finishReply() {
    reply = undefined;
    waitForSpeech();
    report("reply-finished");
  }

  function handle(event: ConversationEvent) {
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        if (turn && deadline !== undefined) report("follow-up-detected");
        turn = { itemId: event.item_id, speaking: true };
        reply = undefined;
        deadline = undefined;
        farewell = false;
        break;
      case "input_audio_buffer.speech_stopped":
        if (turn && (!event.item_id || !turn.itemId || event.item_id === turn.itemId)) turn.speaking = false;
        break;
      case "response.created":
        if (!turn || turn.speaking) return;
        deadline = undefined;
        reply = event.response?.id ? { id: event.response.id, state: "generating" } : undefined;
        break;
      case "response.done": {
        const done = event.response;
        if (!reply || done?.id !== reply.id || done.status !== "completed") return;
        const output = done.output ?? [];
        const calls = output.filter(item => item.type === "function_call");
        if (calls.length) {
          if (confirmFarewell && calls.length === 1 && calls[0]?.name === hangupTool.name) {
            farewell = clearEndIntent(calls[0].arguments);
            waitForSpeech();
          }
          return;
        }
        const message = output.find(item => item.type === "message");
        if (!message) return;
        // Playback can drain before or after response.done.
        const hasAudio = playingId === done.id || message.content?.some(
          part => part.type === "output_audio" || part.type === "audio",
        );
        if (hasAudio && reply.state !== "drained") reply.state = "waiting-for-audio";
        else finishReply();
        break;
      }
      case "output_audio_buffer.started":
        playingId = event.response_id;
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        if (!event.response_id) return;
        if (playingId === event.response_id) playingId = undefined;
        if (reply?.id === event.response_id) {
          if (reply.state === "waiting-for-audio") finishReply();
          else reply.state = "drained";
        } else if (!turn && deadline !== undefined) waitForSpeech();
        break;
    }
  }

  function stopReason(): StopReason | undefined {
    if (farewell) return "spoken-farewell";
    if (playingId || deadline === undefined || performance.now() < deadline) return;
    return turn ? "follow-up-silence" : "initial-silence";
  }

  return { open: () => { if (!turn) waitForSpeech(); }, handle, stopReason };
}
