export type TranscriptLine = { role: 'user' | 'ultron' | 'system'; text: string; meta?: string };

const HIDDEN_SYSTEM_IGNORE = /^Ignored\b.*\((?:sounded like noise|my own voice)\)\.?$/;

/**
 * Show conversation lines and actionable system diagnostics (mic errors,
 * speech fallback, voice-check rejections), while hiding noisy background
 * noise/echo auto-ignores.
 */
export function shouldShowTranscriptLine(line: Pick<TranscriptLine, 'role' | 'text'>): boolean {
  if (line.role !== 'system') return true;
  return !HIDDEN_SYSTEM_IGNORE.test(line.text);
}

export type RecognitionErrorDecision = {
  fallbackToWhisper: boolean;
  retryMs: number;
  nextNetworkErrors: number;
  logMessage: string | null;
};

const IMMEDIATE_WHISPER_FALLBACK_ERRORS = new Set([
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'language-not-supported',
]);

/** Decide whether a browser SpeechRecognition error should retry or switch to Whisper. */
export function classifyRecognitionError(
  error: string,
  consecutiveNetworkErrors: number,
  detail = '',
): RecognitionErrorDecision {
  const suffix = detail ? ` (${detail})` : '';
  if (error === 'no-speech' || error === 'aborted') {
    return { fallbackToWhisper: false, retryMs: 0, nextNetworkErrors: consecutiveNetworkErrors, logMessage: null };
  }
  if (error === 'network') {
    const next = consecutiveNetworkErrors + 1;
    if (next < 3) {
      return {
        fallbackToWhisper: false,
        retryMs: 1000,
        nextNetworkErrors: next,
        logMessage: `Speech recognition: ${error}${suffix}`,
      };
    }
    return {
      fallbackToWhisper: true,
      retryMs: 0,
      nextNetworkErrors: next,
      logMessage: `Browser speech recognition unavailable (${error}); using local Whisper.`,
    };
  }
  if (IMMEDIATE_WHISPER_FALLBACK_ERRORS.has(error)) {
    return {
      fallbackToWhisper: true,
      retryMs: 0,
      nextNetworkErrors: consecutiveNetworkErrors,
      logMessage: `Browser speech recognition unavailable (${error}); using local Whisper.`,
    };
  }
  return {
    fallbackToWhisper: false,
    retryMs: 0,
    nextNetworkErrors: consecutiveNetworkErrors,
    logMessage: `Speech recognition: ${error}${suffix}`,
  };
}

/**
 * Detect when browser speech recognition keeps closing within a few seconds with no
 * speech results (e.g. Edge online speech disabled), so Ultron falls back to
 * local Whisper instead of restarting in an endless loop.
 */
export function shouldFallbackOnEmptyEnd(
  hadResult: boolean,
  hadExpectedNoSpeech: boolean,
  durationMs: number,
  consecutiveRapidEnds: number,
  // Edge with online speech off can stay open about a second and end with nothing
  // (#77); kept short so a normal pause in Chrome doesn't count.
  thresholdMs = 2000,
  limit = 3,
): { fallbackToWhisper: boolean; nextRapidEnds: number } {
  if (hadResult || hadExpectedNoSpeech || durationMs >= thresholdMs) {
    return { fallbackToWhisper: false, nextRapidEnds: 0 };
  }
  const nextRapidEnds = consecutiveRapidEnds + 1;
  return { fallbackToWhisper: nextRapidEnds >= limit, nextRapidEnds };
}
