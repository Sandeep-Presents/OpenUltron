/** Ears and mouth: the phone's own speech recognition and its own voice. */
import * as Speech from 'expo-speech';
import { asking, care, type Said } from './phone/care';
import type { Language } from './text';

type Recognizer = typeof import('expo-speech-recognition').ExpoSpeechRecognitionModule;
/** Null in Expo Go, which doesn't have it. */
let recognizer: Recognizer | null = null;
try {
  recognizer = (require('expo-speech-recognition') as typeof import('expo-speech-recognition')).ExpoSpeechRecognitionModule;
} catch {
  /* typing still works */
}

const WHY: Record<string, string> = {
  'not-allowed': 'Ultron needs the microphone to hear you. Allow it in your phone’s settings, or type instead.',
  'service-not-allowed': 'This phone has no speech recognition switched on. Install or enable “Speech Recognition & Synthesis” from Google, or type instead.',
  'language-not-supported': 'Your phone can’t recognise that language yet. Download it in your phone’s speech settings, or type instead.',
  network: 'Your phone needs the internet to understand speech. Type instead, or download the language for offline use.',
};

/** Indian English for someone in India, and so on. */
function tag(language: Language): string {
  if (language === 'hi') return 'hi-IN';
  const own = Intl.DateTimeFormat().resolvedOptions().locale;
  return /^en-[A-Z]{2}$/.test(own) ? own : 'en-US';
}

/** One thing the person says, as text; '' when they said nothing. Aborting gives '' at once. */
export async function hear(
  language: Language, signal: AbortSignal, on: { start: () => void; level: (n: number) => void; words: (text: string) => void },
): Promise<string> {
  const r = recognizer;
  if (!r) throw new Error('Listening needs the full Ultron app, not Expo Go. You can type instead.');
  if (!(await r.getPermissionsAsync()).granted && !(await asking(() => r.requestPermissionsAsync())).granted) throw new Error(WHY['not-allowed']);
  if (!r.isRecognitionAvailable()) throw new Error(WHY['service-not-allowed']);
  if (signal.aborted) return '';
  return new Promise<string>((resolve, reject) => {
    let said = '';
    const finish = (act: () => void) => {
      subs.forEach((s) => s.remove());
      signal.removeEventListener('abort', abort);
      act();
    };
    const abort = () => {
      finish(() => resolve(''));
      r.abort();
    };
    const subs = [
      r.addListener('start', on.start),
      r.addListener('volumechange', (e) => on.level(Math.min(1, Math.max(0, (e.value + 2) / 12)))), // it gives -2 to 10
      r.addListener('result', (e) => {
        said = e.results[0]?.transcript ?? said;
        on.words(said);
      }),
      r.addListener('end', () => finish(() => resolve(said.trim()))),
      r.addListener('error', (e) => {
        if (['no-speech', 'speech-timeout', 'aborted'].includes(e.error)) finish(() => resolve(said.trim()));
        else finish(() => reject(new Error(WHY[e.error] ?? 'Your phone couldn’t understand that. Try again, or type.')));
      }),
    ];
    signal.addEventListener('abort', abort);
    r.start({ lang: tag(language), interimResults: true, volumeChangeEventOptions: { enabled: true, intervalMillis: 100 } });
  });
}

/** The person tapped "done": what was heard so far still counts. */
export const doneTalking = () => recognizer?.stop();

/** Why the owner hears nothing. */
export const SILENT: Partial<Record<Said, string>> = {
  muted: 'Your media volume is at zero, so you can’t hear me. Turn it up with the volume buttons.',
  none: 'Your phone has no speech engine, so I can’t talk. Install “Speech Recognition & Synthesis” from Google.',
  failed: 'Your phone’s speech engine doesn’t answer, so I can’t talk. Check “Text-to-speech output” in your phone’s settings.',
};

/** Say it, wait until it has been said, and tell how that went. */
export async function say(text: string, signal: AbortSignal): Promise<Said> {
  if (signal.aborted) return 'stopped';
  const hindi = /[\u0900-\u097f]/.test(text);
  const stop = () => void (care ? care.hush().catch(() => undefined) : Speech.stop());
  signal.addEventListener('abort', stop);
  try {
    if (care) return await care.say(text, hindi).catch(() => 'failed' as const);
    return await new Promise<Said>((end) => {
      Speech.speak(text, { language: hindi ? 'hi-IN' : 'en-GB', pitch: 0.8, onDone: () => end('said'), onStopped: () => end('stopped'), onError: () => end('failed') });
    });
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
