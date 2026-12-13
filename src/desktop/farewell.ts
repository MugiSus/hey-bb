// Match the user's whole utterance so discussing a farewell does not hang up.
export function isSpokenFarewell(transcript: string) {
  const text = transcript.normalize("NFKC").toLowerCase().trim()
    .replace(/[\s、,。.!！]+$/u, "").replace(/\s+/gu, " ");
  const japanese = text.replace(/\s/g, "").replace(/^(?:どうも)?ありがとう(?:ございました)?[、,。]*/u, "");
  return /^(?:(?:それじゃ(?:あ)?|じゃあ?)[、,。]*)?(?:ばいばい|バイバイ|じゃあ?ね|じゃあ?な|またね|また今度ね|さよ(?:う)?なら)[ー〜~]*$/u.test(japanese) ||
    /^(?:はい[、,]?)?(?:終了|終了して|通話(?:を)?終了(?:して)?|通話を切って)$/u.test(text.replace(/\s/g, "")) ||
    /^(?:(?:thanks|thank you)[,.! ]+)?(?:bye(?:[- ]bye)?|goodbye|see you(?: later)?|talk to you later|end (?:the )?call|hang up)$/u.test(text);
}
