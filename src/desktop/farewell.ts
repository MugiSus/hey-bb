import { toast } from "sonner";
import type { Activity } from "../protocol";

const prompts = {
  ja: {
    title: "通話を終了しますか？", help: "「終了」と言うか、ボタンを選んでください。",
    end: "終了", keep: "続ける", spoken: "通話を終了しますか？ 終わる場合は、終了、と答えてください。",
  },
  en: {
    title: "End this call?", help: "Say “end call” or choose a button.",
    end: "End call", keep: "Continue", spoken: "To hang up, say end call.",
  },
};
type Language = keyof typeof prompts;
const waitMs = 10_000;

// Match a complete final user utterance. Quoted words, partial transcripts
// and text produced by the assistant must never count as confirmation.
function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().trim().replace(/[\s、,。.!！]+$/u, "").replace(/\s+/gu, " ");
}

function farewell(text: string): Language | undefined {
  if (/^(ばいばい|バイバイ|じゃあね|じゃあねー|じゃあな|またね|ありがとう|ありがとうございました|さようなら|終了|通話終了|通話を終了して)$/.test(text)) return "ja";
  if (/^(bye|bye bye|bye-bye|goodbye|thank you|thanks|end call|end the call)$/.test(text)) return "en";
}

function confirmed(text: string) {
  return /^(?:はい[、, ]*)?(?:終了|通話終了|終了して|通話を終了して)$/.test(text) ||
    /^(?:yes[, ]+)?end (?:the )?call$/.test(text);
}

function speakLocally(language: Language) {
  const synth = window.speechSynthesis;
  if (!synth || synth.speaking || synth.pending) return;
  const voice = synth.getVoices().find(v => v.localService && v.lang.toLowerCase().startsWith(language));
  if (!voice) return;
  const speech = new SpeechSynthesisUtterance(prompts[language].spoken);
  speech.voice = voice;
  speech.lang = voice.lang;
  synth.speak(speech);
}

export function createFarewell(signal: AbortSignal, report: (event: Activity) => void, resumeIdle: () => void) {
  let pending: Language | undefined;
  let prompt: { id: string; expires: number } | undefined;
  let answerId: string | undefined;
  let timeout: number | undefined;
  let accepted = false;

  function clear() {
    pending = undefined;
    window.clearTimeout(timeout);
    const current = prompt;
    prompt = undefined;
    if (current) toast.dismiss(current.id);
  }
  signal.addEventListener("abort", clear, { once: true });

  function settle(id: string, outcome: "end" | "cancel" | "timeout") {
    if (prompt?.id !== id || signal.aborted) return;
    accepted = outcome === "end" && performance.now() < prompt.expires;
    clear();
    if (!accepted) {
      report(outcome === "cancel" ? "end-cancelled" : "end-timeout");
      resumeIdle();
    }
  }

  function ask() {
    if (!pending || prompt || accepted || signal.aborted) return;
    const language = pending;
    pending = undefined;
    const id = crypto.randomUUID();
    const copy = prompts[language];
    answerId = undefined;
    prompt = { id, expires: performance.now() + waitMs };
    timeout = window.setTimeout(() => settle(id, "timeout"), waitMs);
    report("end-prompt");
    toast(copy.title, {
      id, duration: Infinity, description: copy.help,
      action: { label: copy.end, onClick: () => settle(id, "end") },
      cancel: { label: copy.keep, onClick: () => settle(id, "cancel") },
      onDismiss: () => settle(id, "cancel"),
    });
    speakLocally(language);
  }

  return {
    ask,
    get waiting() { return Boolean(prompt); },
    get accepted() { return accepted; },
    speechStarted(itemId?: string) {
      pending = undefined;
      if (!prompt) return;
      if (!itemId || answerId || performance.now() >= prompt.expires) settle(prompt.id, "cancel");
      else answerId = itemId;
    },
    transcript(itemId: string, transcript: string) {
      const text = normalize(transcript);
      // A late answer to a dismissed prompt must not open another one.
      if (itemId === answerId) {
        if (prompt) settle(prompt.id, confirmed(text) ? "end" : "cancel");
        return;
      }
      if (!prompt) pending = farewell(text);
    },
  };
}
