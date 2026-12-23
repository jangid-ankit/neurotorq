import {
  appendRuleToSystemPrompt,
  cleanRewrittenSystemPrompt,
  parsePromptCorrectionIntent,
} from '../promptCorrection';

describe('promptCorrection', () => {
  it('detects show, reset, append, replace, and rewrite intents', () => {
    expect(parsePromptCorrectionIntent('Show your system prompt')).toEqual({
      kind: 'show',
    });
    expect(parsePromptCorrectionIntent('What are your instructions?')).toEqual({
      kind: 'show',
    });
    expect(parsePromptCorrectionIntent('Reset your system prompt')).toEqual({
      kind: 'reset',
    });
    expect(
      parsePromptCorrectionIntent(
        'Add to your system prompt: warn me above 4500 RPM',
      ),
    ).toEqual({
      kind: 'append',
      text: 'warn me above 4500 RPM',
    });
    expect(
      parsePromptCorrectionIntent('From now on, keep answers under 15 words.'),
    ).toEqual({
      kind: 'append',
      text: 'keep answers under 15 words',
    });
    expect(
      parsePromptCorrectionIntent(
        'Set your system prompt to You are a concise Honda CB350RS co-pilot.',
      ),
    ).toEqual({
      kind: 'replace',
      text: 'You are a concise Honda CB350RS co-pilot.',
    });
    expect(
      parsePromptCorrectionIntent(
        'Rewrite your system prompt so you sound calmer and always mention oil temp',
      ),
    ).toEqual({
      kind: 'rewrite',
      feedback: 'you sound calmer and always mention oil temp',
    });
    expect(parsePromptCorrectionIntent("What's my speed?")).toBeNull();
  });

  it('appends rules cleanly with a single trailing period', () => {
    expect(
      appendRuleToSystemPrompt('Base prompt.', 'Keep it short.'),
    ).toBe('Base prompt. Keep it short.');
  });

  it('strips leaked think tags, code fences, and outer quotes', () => {
    expect(
      cleanRewrittenSystemPrompt(
        'draft</think>\n```\n"Be concise and clear."\n```',
      ),
    ).toBe('Be concise and clear.');
  });
});
