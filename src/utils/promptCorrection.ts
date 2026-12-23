export type PromptCorrectionIntent =
  | {kind: 'show'}
  | {kind: 'reset'}
  | {kind: 'append'; text: string}
  | {kind: 'replace'; text: string}
  | {kind: 'rewrite'; feedback: string};

function normalizeQuotes(input: string): string {
  return input.trim().replace(/[\u2018\u2019]/g, "'");
}

/**
 * Detects conversational requests to inspect, reset, append, replace, or
 * LLM-rewrite the active Pal's system prompt (the manual + LLM correction loop).
 */
export function parsePromptCorrectionIntent(
  rawText: string,
): PromptCorrectionIntent | null {
  const text = normalizeQuotes(rawText);
  if (!text || text.length > 600) {
    return null;
  }
  const lower = text.toLowerCase().replace(/[?.!]+$/g, '').trim();

  if (
    /^(show|read|display|print|what('?s| is| are)) (me )?(your|the) (current )?(system prompt|instructions)$/.test(
      lower,
    )
  ) {
    return {kind: 'show'};
  }

  if (
    /^(reset|restore) (your|the) (system prompt|instructions)( to default)?$/.test(
      lower,
    )
  ) {
    return {kind: 'reset'};
  }

  const appendMatch = text.match(
    /^(?:add(?: to)? (?:your |the )?(?:system prompt|instructions)[:\s]+|from now on[,\s]+|always remember to\s+)(.+)$/i,
  );
  if (appendMatch && appendMatch[1].trim().length >= 3) {
    return {kind: 'append', text: appendMatch[1].trim().replace(/[.]+$/, '')};
  }

  const replaceMatch = text.match(
    /^(?:set|replace) (?:your |the )?(?:system prompt|instructions) (?:to|with)[:\s]+(.+)$/i,
  );
  if (replaceMatch && replaceMatch[1].trim().length >= 5) {
    return {kind: 'replace', text: replaceMatch[1].trim()};
  }

  const rewriteMatch = text.match(
    /^(?:update|tweak|change|modify|improve|rewrite|adjust) (?:your |the )?(?:system prompt|instructions)\s*(?:to|so|by|:)?\s*(.+)$/i,
  );
  if (rewriteMatch && rewriteMatch[1].trim().length >= 3) {
    return {kind: 'rewrite', feedback: rewriteMatch[1].trim()};
  }

  return null;
}

/** Appends a single instruction cleanly onto an existing system prompt. */
export function appendRuleToSystemPrompt(
  currentPrompt: string,
  rule: string,
): string {
  const base = currentPrompt.trim();
  const cleanRule = rule.trim().replace(/[.]+$/, '');
  if (!cleanRule) {
    return base;
  }
  const sentence = `${cleanRule}.`;
  return base ? `${base} ${sentence}` : sentence;
}

/** Cleans LLM output when rewriting a system prompt (strips fences/think/quotes). */
export function cleanRewrittenSystemPrompt(rawOutput: string): string {
  let out = rawOutput.trim();
  const closeIdx = out.lastIndexOf('</think>');
  if (closeIdx !== -1) {
    out = out.slice(closeIdx + '</think>'.length).trim();
  }
  out = out.replace(/^```(?:\w+)?\s*/i, '').replace(/\s*```$/i, '').trim();
  out = out.replace(/^["']|["']$/g, '').trim();
  return out;
}

export function buildPromptRewriteMessages(
  currentPrompt: string,
  feedback: string,
): Array<{role: 'system' | 'user'; content: string}> {
  return [
    {
      role: 'system',
      content:
        'You rewrite assistant system prompts. Return ONLY the complete updated system prompt text — no quotes, no Markdown fences, no commentary, no preamble. Keep it concise (under 120 words) and preserve existing facts and safety rules unless asked to change them.',
    },
    {
      role: 'user',
      content: `Current system prompt:\n${currentPrompt.trim()}\n\nRequested change:\n${feedback.trim()}`,
    },
  ];
}
