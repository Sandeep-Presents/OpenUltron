/** Questions that are asked and answered aloud. */
import type { Command } from './commands.ts';
import type { Question } from './run.ts';
import type { Answer } from './screen.ts';

const NO = /\b(?:no|nope|nah|not|don'?t|do not|cancel|stop|wait|never|nahi|nahin|mat)\b|नहीं|नही|मत|रुको|रद्द/iu;
const ALWAYS = /\balways\b|हमेशा/iu;
const YES = /^(?:yes|yeah|yep|yup|sure|ok|okay|alright|all right|go ahead|go on|do it|please do|confirm|correct|right|send|allow|open|tap|this time|haan|haa|han|ji|theek hai|kar do|bhej do)\b|^(?:हाँ|हां|हा|जी|ठीक|कर दो|भेज)/iu;

/** Null when it isn't plainly one or the other: then only a tap counts. "No" wins. */
export function yesNo(said: string): Answer | null {
  const text = said.trim();
  if (!text || text.split(/\s+/).length > 6) return null;
  if (NO.test(text)) return false;
  if (ALWAYS.test(text)) return 'always';
  return YES.test(text) ? true : null;
}

/** A question in a breath. What can't be taken back, or costs money, always needs a finger. */
export function aloud(q: Question): string {
  const quote = (q.lines ?? []).find((l) => !/^(?:On the screen|For|It reads|It asks)\b/.test(l) && l.includes(':'));
  const what = `${q.title}${q.app || !quote ? '' : ` ${quote.slice(0, 160)}.`}`;
  return q.danger ? `${what} Please tap your answer.` : `${what} ${q.always ? 'Say yes, always, or no.' : 'Say yes or no.'}`;
}

/**
 * Anyone near a locked phone can say "Hey Ultron". So until it is unlocked, Ultron
 * does only what the lock screen itself offers: nothing private, and no changes.
 */
export const whileLocked = (c: Command | null): boolean =>
  !!c && (c.name === 'phone_status' || c.name === 'phone_media' || (c.name === 'phone_switch' && c.args.what === 'flashlight'));

/** Only its name was heard again, and nothing to do. */
export const onlyName = (said: string): boolean => /^\W*(?:hey|hi|ok|okay)?\W*(?:ultron|altron|ultra|अल्ट्रॉन)?\W*$/iu.test(said) && !/[\u0900-\u097f]/.test(said.replace(/अल्ट्रॉन/g, ''));
