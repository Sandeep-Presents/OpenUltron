import { describe, expect, it } from 'vitest';
import { classifyRecognitionError, shouldFallbackOnEmptyEnd, shouldShowTranscriptLine } from './hudMic';

describe('shouldShowTranscriptLine', () => {
  it('shows user, assistant, and actionable system diagnostics', () => {
    expect(shouldShowTranscriptLine({ role: 'user', text: 'hello' })).toBe(true);
    expect(shouldShowTranscriptLine({ role: 'ultron', text: 'hi' })).toBe(true);
    expect(shouldShowTranscriptLine({ role: 'system', text: 'Microphone unavailable: Permission denied' })).toBe(true);
    expect(
      shouldShowTranscriptLine({
        role: 'system',
        text: 'Browser speech recognition unavailable (audio-capture); using local Whisper.',
      }),
    ).toBe(true);
    expect(shouldShowTranscriptLine({ role: 'system', text: "Didn't catch that: Speech backend not configured" })).toBe(
      true,
    );
    expect(shouldShowTranscriptLine({ role: 'system', text: 'Ignored “open edge” (not your voice).' })).toBe(true);
  });

  it('hides noisy background ignore messages', () => {
    expect(shouldShowTranscriptLine({ role: 'system', text: 'Ignored “thank you” (sounded like noise).' })).toBe(false);
    expect(shouldShowTranscriptLine({ role: 'system', text: 'Ignored “Ultron online” (my own voice).' })).toBe(false);
  });
});

describe('classifyRecognitionError', () => {
  it('falls back to Whisper immediately on blocked or audio-capture errors', () => {
    for (const err of ['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']) {
      const d = classifyRecognitionError(err, 0);
      expect(d.fallbackToWhisper).toBe(true);
      expect(d.logMessage).toContain(err);
    }
  });

  it('retries network errors twice before falling back to Whisper', () => {
    const first = classifyRecognitionError('network', 0);
    expect(first.fallbackToWhisper).toBe(false);
    expect(first.retryMs).toBe(1000);
    expect(first.nextNetworkErrors).toBe(1);

    const second = classifyRecognitionError('network', first.nextNetworkErrors);
    expect(second.fallbackToWhisper).toBe(false);
    expect(second.nextNetworkErrors).toBe(2);

    const third = classifyRecognitionError('network', second.nextNetworkErrors);
    expect(third.fallbackToWhisper).toBe(true);
    expect(third.nextNetworkErrors).toBe(3);
  });

  it('ignores transient no-speech and aborted events', () => {
    expect(classifyRecognitionError('no-speech', 0)).toEqual({
      fallbackToWhisper: false,
      retryMs: 0,
      nextNetworkErrors: 0,
      logMessage: null,
    });
    expect(classifyRecognitionError('aborted', 1)).toEqual({
      fallbackToWhisper: false,
      retryMs: 0,
      nextNetworkErrors: 1,
      logMessage: null,
    });
  });
});

describe('shouldFallbackOnEmptyEnd', () => {
  it('triggers Whisper fallback after 3 consecutive rapid empty ends', () => {
    const r1 = shouldFallbackOnEmptyEnd(false, false, 100, 0);
    expect(r1).toEqual({ fallbackToWhisper: false, nextRapidEnds: 1 });
    const r2 = shouldFallbackOnEmptyEnd(false, false, 120, r1.nextRapidEnds);
    expect(r2).toEqual({ fallbackToWhisper: false, nextRapidEnds: 2 });
    const r3 = shouldFallbackOnEmptyEnd(false, false, 80, r2.nextRapidEnds);
    expect(r3).toEqual({ fallbackToWhisper: true, nextRapidEnds: 3 });
  });

  it('resets the rapid-end counter when speech or normal idle timeout occurs', () => {
    expect(shouldFallbackOnEmptyEnd(true, false, 100, 2)).toEqual({ fallbackToWhisper: false, nextRapidEnds: 0 });
    expect(shouldFallbackOnEmptyEnd(false, true, 100, 2)).toEqual({ fallbackToWhisper: false, nextRapidEnds: 0 });
    expect(shouldFallbackOnEmptyEnd(false, false, 2500, 2)).toEqual({ fallbackToWhisper: false, nextRapidEnds: 0 });
  });

  it('counts Edge-style empty ends that stay open a second or more (#77)', () => {
    expect(shouldFallbackOnEmptyEnd(false, false, 1500, 2)).toEqual({ fallbackToWhisper: true, nextRapidEnds: 3 });
  });
});
