// An agent that closes an issue as done with a comment that asks the user to
// decide or act leaves that ask in prose only. Nothing reaches the user's
// inbox, and the closed issue shows nothing waiting on them. This finds such
// asks so the done transition can send the agent to a question card instead.

const HEADING_ASK =
  /^[ \t]*(?:#{1,6}[ \t]*|\*\*[ \t]*)(?:your (?:decision|call|choice|answer|input|step|turn|action)|decision needed|action needed|over to you)\b/im;

const SENTENCE_ASKS: RegExp[] = [
  /\b(?:tell|let) me (?:which|what|if|whether|how)\b/i,
  /\bwhich (?:one|option)\b[^.\n?]*\b(?:do|would) you\b/i,
  /\b(?:do|would) you (?:want|like|prefer)\b[^.\n]*\?/i,
  /\bshould I\b[^.\n]*\?/i,
  /\bplease (?:confirm|choose|decide|pick|approve|reply|answer)\b/i,
  /\b(?:you need to|you have to|you must|needs you to)\s+(?:run|apply|approve|merge|choose|decide|confirm|reply)\b/i,
];

function stripQuotedText(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/^[ \t]*>.*$/gm, " ");
}

/** Returns the text that asks the user for something, or null. */
export function findUserAskInClosingComment(text: string | null | undefined): string | null {
  if (!text) return null;
  const body = stripQuotedText(text);
  for (const pattern of [HEADING_ASK, ...SENTENCE_ASKS]) {
    const match = body.match(pattern);
    if (match) return match[0].replace(/[#*]/g, "").trim();
  }
  return null;
}
