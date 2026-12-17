/**
 * "Open Asha's profile", "open messages in LinkedIn": something on a screen, not
 * an app. Ultron looks at that screen before anything else. When the thing is
 * plainly there it is pressed right away, without the AI model; otherwise the
 * model starts with the screen in front of it.
 */
import { FILLER } from './commands.ts';

/** *app*: where to look, or '' for the app in front. *thing*: what to press, or '' when there is more to do than that. */
export type Aim = { app: string; thing: string };

const HERE = /[\s,]+(?:(?:(?:on|in|from|at|of|inside) )(?:my |the |this )*(?:current(?:ly)? |open(?:ed)? |same )?(?:screen|page|app)|(?:from |right )?here)(?: (?:right )?now)?$/iu;
const ABOUT_HERE = /\b(?:(?:this|these|current|my) (?:\p{L}+ )?(?:screen|page|app|post|photo|picture|video|message|chat|profile|article|product|comment|email|person)s?|on (?:the|my) screen)\b/iu;
const INSIDE = /^(.+?)[\s,]+(?:on|in|from|inside) (?:the |my )?([\p{L}\p{M}\p{N} .'&+-]{1,40}?)(?: app)?$/iu;
const PRESS = /^(?:open|tap|click|press|select|view|visit|go to|show(?: me)?)(?: on| up)? (?:the |my )?(.+)$/iu;
/** Said over another app, these are about what is in it. */
const DO = /^(?:open|tap|click|press|select|view|visit|go to|like|follow|unfollow|comment|reply|type|accept)\b/iu;
const MORE = /,|\b(?:and|then|after|if|unless|but)\b/iu;

/** Where *said* points to, or null when it isn't about a screen. *over*: Ultron was called from on top of another app. */
export function aim(said: string, over: boolean, isApp: (name: string) => boolean): Aim | null {
  const text = said.trim().replace(FILLER, '').trim();
  const thing = (words: string) => {
    const t = words.match(PRESS)?.[1].trim() ?? '';
    return MORE.test(t) || /^(?:it|this|that|them|one)$/i.test(t) ? '' : t;
  };
  if (HERE.test(text)) return { app: '', thing: thing(text.replace(HERE, '')) };
  const inside = text.match(INSIDE);
  if (inside && isApp(inside[2]) && (PRESS.test(text) || DO.test(text)) && !MORE.test(text)) return { app: inside[2].trim(), thing: thing(inside[1]) };
  if (ABOUT_HERE.test(text) || (over && DO.test(text))) return { app: '', thing: thing(text) };
  return null;
}

/** "Still not opened", "try again": about what was asked before. */
export const isAgain = (said: string) =>
  /^(?:no[\s,]+)?(?:(?:it(?:'?s| is| has| was| did)? ?|you )?(?:still )?(?:not|didn'?t|did not|hasn'?t|doesn'?t|isn'?t)(?: (?:open|work|happen|do|done|go|play|start)\p{L}*)(?: it| yet| up| again)*|(?:please )?(?:try|do)(?: it| that)? (?:again|once more)|again)$/iu
    .test(said.trim().replace(FILLER, '').trim());

const plain = (text: string) => text.toLowerCase().replace(/['’]s\b/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
/** "messages", "message" and "messaging" are one word here. */
const stem = (word: string) => (word.length > 4 ? word.replace(/(?:ings?|es|s|e)$/, '') : word);
/** What kind of thing it is, which the app itself often doesn't say. */
const KIND = new Set(['profile', 'page', 'button', 'icon', 'tab', 'section', 'post', 'chat', 'conversation', 'option', 'link', 'account']);
/** Buttons about a thing that don't open it. */
const OTHER = new Set(['dismiss', 'hide', 'more', 'options', 'close', 'remove', 'delete', 'report', 'block', 'unfollow', 'follow', 'like', 'unlike', 'react', 'share', 'send', 'comment', 'reply', 'mute', 'call', 'save', 'connect', 'repost', 'control', 'invite', 'add', 'message', 'play', 'stop', 'not', 'clear', 'cancel', 'edit']);

/** The one button on *screen* that *thing* names, or null when that isn't plain. *screen* is what describe() in Screen.kt wrote. */
export function pick(screen: string[], thing: string): { number: number; name: string } | null {
  const said = plain(thing);
  const kinds = said.filter((w) => KIND.has(w));
  const names = said.filter((w) => !KIND.has(w));
  const want = (names.length ? names : said).map(stem);
  if (!want.length) return null;
  let best: { number: number; name: string; score: number } | null = null;
  for (const line of screen) {
    const m = line.match(/^\[(\d+)\] button "(.*)"$/s);
    if (!m) continue;
    const words = plain(m[2]);
    const has = words.map(stem);
    if (!want.every((w) => has.includes(w))) continue;
    if (words.slice(0, 2).some((w) => OTHER.has(w) && !want.includes(stem(w)))) continue;
    const first = want.every((w, i) => has[i] === w);
    const score = (has.length === want.length && first ? 4 : first ? 3 : 0) + (names.length && kinds.some((k) => words.includes(k)) ? 5 : 0);
    if (score && (!best || score > best.score)) best = { number: Number(m[1]), name: m[2].split(/[,•·|\n]/)[0].trim().slice(0, 60), score };
  }
  return best && { number: best.number, name: best.name };
}
