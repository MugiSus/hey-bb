// Types and wire values shared by BB's desktop and server bundles.
export const phases = ["starting", "listening", "paused", "blocked", "unavailable", "needs-handsfree"] as const;
export type Phase = typeof phases[number];
export const startupMs = 15_000;

export type Wake = {
  id: string;
  hostId: string;
  speechPauseMs: number;
  idleTimeoutMs: number;
  confirmFarewell: boolean;
};

export const activities = [
  "speech-pause-applied", "speech-pause-unavailable", "ready-sound-played",
  "reply-finished", "follow-up-detected", "end-prompt", "end-cancelled", "end-timeout",
] as const;
export type Activity = typeof activities[number];
export const stopReasons = ["initial-silence", "follow-up-silence", "confirmed-end"] as const;
export type StopReason = typeof stopReasons[number];
export const actions = [
  "starting", "already-connected", "control-unavailable", "channel-closed", "observe", "keep-alive",
  ...activities, ...stopReasons,
] as const;
export type Action = typeof actions[number];
export type Receipt = { ok?: true; active?: boolean; connected?: boolean };
