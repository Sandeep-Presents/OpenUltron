/**
 * Simple phone commands, understood here without an AI model, so they are instant
 * and work offline. Each pattern covers the whole sentence; anything longer goes
 * to the AI model, which has the same tools.
 */
import { findApp, findPermission, findSettingsPage } from './apps.ts';

/** What Ultron can switch on and off itself. */
export const SWITCHES = ['wifi', 'bluetooth', 'mobile_data', 'location', 'airplane_mode', 'battery_saver', 'dark_mode', 'flashlight'];
const SWITCH_WORDS: [RegExp, string][] = [
  [/^(?:dark|night) (?:mode|theme)$/i, 'dark_mode'],
  [/^(?:flash ?light|torch|torch ?light|flash)$/i, 'flashlight'],
  [/^(?:battery saver|power sav(?:er|ing)(?: mode)?|low power mode)$/i, 'battery_saver'],
];
/** Buttons of the phone itself, and scrolling. */
export const BUTTONS = ['home', 'back', 'recent_apps', 'notifications', 'quick_settings', 'lock', 'screenshot', 'scroll_down', 'scroll_up'] as const;

export type Args = Record<string, unknown>;
export type Command = { name: string; args: Args };

/** The groups of phone tools that can be switched off in Settings. Their tools are described in tools.ts. */
export const GROUPS = {
  apps: ['phone_open_app', 'phone_open_settings', 'phone_maps', 'phone_brightness', 'phone_status', 'phone_switch', 'phone_web_search', 'phone_play', 'phone_media', 'phone_search_in_app'],
  alarms: ['phone_alarm', 'phone_timer', 'phone_reminders'],
  contacts: ['phone_contacts'],
  calendar: ['phone_calendar'],
  messages: ['phone_call', 'phone_message'],
  location: ['phone_location'],
  clipboard: ['phone_clipboard'],
  care: ['phone_storage', 'phone_speed', 'phone_clean', 'phone_apps', 'phone_app_access', 'phone_clear_caches'],
  screen: ['phone_use_app', 'phone_press'],
} as const;
export type Group = keyof typeof GROUPS;
export type Access = Record<Group, boolean>;

export const groupsOn = (access: Access) => (Object.keys(GROUPS) as Group[]).filter((g) => access[g]);
export const allowed = (name: string, access: Access) =>
  groupsOn(access).some((g) => (GROUPS[g] as readonly string[]).includes(name));

const two = (n: number) => String(n).padStart(2, '0');
/** Local time the way the tools write it: 2026-03-01 18:30. */
export const stamp = (d: Date) =>
  `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;

/** Read a tool's local "YYYY-MM-DD[ HH:MM[:SS]]". Null when it isn't a real date. */
export function parseStamp(value: unknown): Date | null {
  const m = String(value ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map((x) => Number(x ?? 0));
  const at = new Date(y, mo - 1, d, h, mi);
  // 31 February would quietly become March.
  return at.getFullYear() === y && at.getMonth() === mo - 1 && at.getDate() === d && h < 24 && mi < 60 ? at : null;
}

/** "7", "7:30 am", "19:05", "noon": the next time the clock shows that. */
export function nextClock(text: string, now: Date, morning = false): Date | null {
  const t = text.trim().toLowerCase().replace(/\./g, '').replace(/\s*o'?clock/, '');
  let h: number, mi = 0, half = '';
  if (t === 'noon' || t === 'midnight') h = t === 'noon' ? 12 : 0;
  else {
    const m = t.match(/^(\d{1,2})(?:[: ](\d{2}))?\s*(am|pm)?$/);
    if (!m) return null;
    h = Number(m[1]);
    mi = Number(m[2] ?? 0);
    half = m[3] ?? '';
    if (h > 23 || mi > 59 || (half && (h < 1 || h > 12))) return null;
    if (half) h = (h % 12) + (half === 'pm' ? 12 : 0);
  }
  const at = new Date(now);
  at.setHours(h, mi, 0, 0);
  // A bare "7" may mean the evening, whichever comes first; "wake me at 7" never does.
  const vague = !half && h >= 1 && h <= 12 && t !== 'noon' && !morning;
  while (at <= now) at.setTime(at.getTime() + (vague ? 12 : 24) * 3600_000);
  return at;
}

const UNIT: Record<string, number> = { s: 1, m: 60, h: 3600 };
const SPAN = String.raw`(\d{1,4}|an?|one|two|three|five|ten|fifteen|twenty|thirty)\s*-?\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)`;
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30 };
const seconds = (n: string, unit: string) => (WORDS[n.toLowerCase()] ?? Number(n)) * UNIT[unit[0].toLowerCase()];

// Not \W: that also strips Hindi letters and vowel signs.
export const FILLER = /^[^\p{L}\p{M}\p{N}+]*((hey|ok|okay)\s+)?(ultron[\s,.!]+)?((please|can you|could you)\s+)*|([\s,]+(please|ultron|sir))*[^\p{L}\p{M}\p{N}%]*$/giu;
const ON_PHONE = /\s+(on|in) (my |the |this )?(phone|mobile)$/i;

type Rule = [RegExp, (m: RegExpMatchArray, now: Date, installed: (app: string) => boolean) => Command | null];
const reminder = (text: string, at: Date | null): Command | null =>
  at && { name: 'phone_reminders', args: { action: 'create', text: text.trim(), at: stamp(at) } };
const page = (words: string): Command | null => {
  const p = findSettingsPage(words);
  return p ? { name: 'phone_open_settings', args: { page: p } } : null;
};
const flip = (words: string, how: string): Command | null => {
  const p = SWITCH_WORDS.find(([w]) => w.test(words.trim()))?.[1] ?? findSettingsPage(words);
  if (!p) return null;
  return SWITCHES.includes(p) ? { name: 'phone_switch', args: { what: p, on: /^(?:on|enable)$/i.test(how) } } : { name: 'phone_open_settings', args: { page: p, flip: true } };
};
const app = (action: string, name: string, installed: (app: string) => boolean): Command | null =>
  installed(name.trim()) ? { name: 'phone_apps', args: { action, name: name.trim() } } : null;
const NAME = String.raw`([\p{L}\p{M}\p{N} .'&+-]{1,40}?)(?: app)?`;

const online = (action: 'block_internet' | 'allow_internet', name: string, installed: (app: string) => boolean): Command | null =>
  installed(name.trim()) ? { name: 'phone_app_access', args: { action, name: name.trim() } } : null;
const takeAway = (words: string, name: string, installed: (app: string) => boolean): Command | null => {
  const permission = findPermission(words);
  return permission && installed(name.trim()) ? { name: 'phone_app_access', args: { action: 'take_away', permission, name: name.trim() } } : null;
};
const THING = String.raw`(?:my |the )?([\p{L} ]{3,20}?)(?: access| permission)?`;

const OPEN = String.raw`(?:open|launch|start|go to)(?: up)? (?:the |my )?${NAME}(?:,? and then|,? then|,? and| &|,)?`;
// "a song", "the song called", "me a video of": not part of the name.
const SONG = String.raw`(?:me )?(?:(?:a|the|this|some) )?(?:(?:song|track|music|video|music video)s?(?: (?:called|named|of|by|by the name(?: of)?))?,? )?(.{2,100}?)`;
// "Google Play Store" is a name.
const PLAY = String.raw`play (?!(?:store|music|games|books|services)$)`;
const known = (name: string, installed: (app: string) => boolean) => !!findApp(name) || installed(name.trim());
const play = (what: string, name?: string): Command => ({ name: 'phone_play', args: { what: what.trim(), ...(name ? { app: name.trim() } : {}) } });
const look = (name: string, query: string, installed: (app: string) => boolean): Command | null =>
  known(name, installed) ? { name: 'phone_search_in_app', args: { app: name.trim(), query: query.trim() } } : null;
const media = (action: string, level?: number): Command => ({ name: 'phone_media', args: { action, ...(level === undefined ? {} : { level }) } });
const PIECE = String.raw`(?:(?:the|this|my) )?(?:song|track|music|video|playback|audio)`;

const press = (button: (typeof BUTTONS)[number]): Command => ({ name: 'phone_press', args: { button } });

const RULES: Rule[] = [
  [/(?:go |press |take me )?(?:to )?(?:the |my )?home(?: ?screen| button)?/i, () => press('home')],
  [/(?:go |press )?back(?: button)?/i, () => press('back')],
  [/(?:(?:open|show|see)(?: me)? )?(?:my |the )?recent apps|switch apps/i, () => press('recent_apps')],
  [/(?:(?:open|show|see|pull down)(?: me)? )?(?:my |the )?notifications?(?: (?:panel|bar|shade))?/i, () => press('notifications')],
  [/(?:(?:open|show)(?: me)? )?(?:the )?quick settings/i, () => press('quick_settings')],
  [/lock (?:the |my )?(?:phone|screen|mobile)/i, () => press('lock')],
  [/(?:take |make |capture )?(?:a )?screen ?shot/i, () => press('screenshot')],
  [/(?:scroll|page) (down|up)(?: (?:a bit|a little|more|again))?/i, (m) => press(/down/i.test(m[1]) ? 'scroll_down' : 'scroll_up')],
  // What is playing now. Before "play …", so "play the next song" isn't a title.
  [new RegExp(String.raw`(?:pause|stop|halt)(?: playing)? ${PIECE}|pause|stop playing`, 'i'), () => media('pause')],
  [new RegExp(String.raw`(?:resume|continue|unpause)(?: playing)?(?: ${PIECE})?`, 'i'), () => media('play')],
  [/(?:(?:play|skip to|go to) )?(?:the )?next(?: (?:song|track|video|one))?|skip(?: (?:this|the))?(?: (?:song|track|video|one))?/i, () => media('next')],
  [/(?:(?:play|go (?:back )?to) )?(?:the )?(?:previous(?: (?:song|track|one))?|last (?:song|track))/i, () => media('previous')],
  [/(?:turn )?(?:the )?volume (up|down)|turn (up|down) (?:the )?volume|(?:make it |play it )?(louder|quieter)/i, (m) => media(/up|louder/i.test(m[1] ?? m[2] ?? m[3]) ? 'louder' : 'quieter')],
  [/(?:set (?:the |my )?|turn (?:the |my )?)?volume (?:to |at )?(\d{1,3})\s*(?:%|percent)?/i, (m) => (Number(m[1]) <= 100 ? media('volume', Number(m[1])) : null)],
  [/mute(?: (?:the )?(?:sound|volume|music|phone|it))?/i, () => media('volume', 0)],
  [new RegExp(String.raw`${OPEN} ${PLAY}${SONG}`, 'iu'), (m, _, installed) => (known(m[1], installed) ? play(m[2], m[1]) : null)],
  [new RegExp(String.raw`${PLAY}${SONG.replace('100}?', '100}')} (?:on|in|from|using|with) (?:the )?${NAME}`, 'iu'), (m, _, installed) => (known(m[2], installed) ? play(m[1], m[2]) : null)],
  // Short, and not a game or "it": those are for the brain.
  [
    new RegExp(String.raw`play (?!(?:me )?(?:(?:a|an|the|some|any|my) )?(?:games?|quiz|chess|cards|trivia|music|songs?|videos?|something|anything|along|with|it|that|this|them|one|store|services)$)(?!.*\b(?:game|quiz|chess|with me|and then)\b)(?!(?:it|that|this again|them|something|anything) )${SONG}`, 'iu'),
    (m) => (m[1].trim().split(/\s+/).length <= 8 ? play(m[1]) : null),
  ],
  [new RegExp(String.raw`${OPEN} (?:search|look|find)(?: up)?(?: for)? (.{2,100})`, 'iu'), (m, _, installed) => look(m[1], m[2], installed)],
  [new RegExp(String.raw`(?:search|look|find) (?:on|in) (?:the )?${NAME} for (.{2,100})`, 'iu'), (m, _, installed) => look(m[1], m[2], installed)],
  [new RegExp(String.raw`(?:search|look|find)(?: up)?(?: for)? (.{2,100}) (?:on|in) (?:the )?${NAME}`, 'iu'), (m, _, installed) => look(m[2], m[1], installed)],
  [new RegExp(String.raw`(?:block|cut off|cut|turn off|switch off|disable|stop) (?:the )?internet(?: access)? (?:for|of|from|to|on) (?:the )?${NAME}`, 'iu'), (m, _, installed) => online('block_internet', m[1], installed)],
  [new RegExp(String.raw`(?:block|cut off|keep) (?:the )?${NAME} (?:from |off )?(?:using )?(?:the )?internet`, 'iu'), (m, _, installed) => online('block_internet', m[1], installed)],
  [new RegExp(String.raw`(?:allow|unblock|turn on|switch on|enable|restore) (?:the )?internet(?: access)? (?:for|of|to|on) (?:the )?${NAME}`, 'iu'), (m, _, installed) => online('allow_internet', m[1], installed)],
  [new RegExp(String.raw`(?:let|allow) (?:the )?${NAME} (?:to )?(?:use|on|back on) the internet`, 'iu'), (m, _, installed) => online('allow_internet', m[1], installed)],
  [new RegExp(String.raw`(?:don'?t let|stop) (?:the )?${NAME} (?:from )?(?:us(?:e|ing)|see(?:ing)?|read(?:ing)?) ${THING}`, 'iu'), (m, _, installed) => takeAway(m[2], m[1], installed)],
  [new RegExp(String.raw`(?:take|remove|revoke) (?:away )?${THING} (?:away )?from (?:the )?${NAME}`, 'iu'), (m, _, installed) => takeAway(m[1], m[2], installed)],
  [
    new RegExp(String.raw`(?:which|what) apps (?:(?:can|may|could) (?:use|see|read|access)|(?:have|has)(?: access to)?|use) ${THING}`, 'iu'),
    (m) => {
      const permission = findPermission(m[1]);
      return permission && { name: 'phone_app_access', args: { action: 'who_can_use', permission } };
    },
  ],
  [
    /(?:(?:show|find|list|remove|delete|uninstall|clean|clear)(?: up)?(?: me)? )(?:all )?(?:my |the )?(?:bloat(?:ware)?|(?:built-?in|pre-?installed) apps)/i,
    () => ({ name: 'phone_clean', args: { what: 'built_in_apps' } }),
  ],
  [/(?:turn|switch) (on|off) (?:the |my )?(.+)/i, (m) => flip(m[2], m[1])],
  [/(enable|disable) (?:the |my )?(.+)/i, (m) => flip(m[2], m[1])],
  [/(?:turn|switch) (?:the |my )?(.+?) (on|off)/i, (m) => flip(m[1], m[2])],
  [/(?:the |my )?(flash ?light|torch|torch ?light|wi-?fi|bluetooth|dark mode) (on|off)/i, (m) => flip(m[1], m[2])],
  [/(?:open|show|go to) (?:the |my )?(?:(.+?) )?settings/i, (m) => page(m[1] ?? 'settings')],
  [/(?:open|launch|start) ([\p{L}\p{M}\p{N} .'&+-]{1,40})/iu, (m, _, installed) => (findApp(m[1]) || installed(m[1]) ? { name: 'phone_open_app', args: { name: m[1].trim() } } : null)],
  [
    /(?:set|create|make) (?:an |my )?alarm (?:for |at )?([\d:. ]+(?:[ap]\.?m\.?)?|noon|midnight)(?: (?:called|named|for|to) (.+))?/i,
    (m, now) => alarm(nextClock(m[1], now), m[2]),
  ],
  [/wake me(?: up)? at ([\d:. ]+(?:[ap]\.?m\.?)?|noon|midnight)/i, (m, now) => alarm(nextClock(m[1], now, true), 'Wake up')],
  [
    new RegExp(String.raw`(?:(?:set|start) (?:a |an )?)?(?:timer (?:for |of )?${SPAN}|${SPAN} timer)`, 'i'),
    (m) => ({ name: 'phone_timer', args: { seconds: seconds(m[1] ?? m[3], m[2] ?? m[4]) } }),
  ],
  [
    new RegExp(String.raw`remind me (?:in|after) ${SPAN} (?:to|about|that) (.+)`, 'i'),
    (m, now) => reminder(m[3], new Date(now.getTime() + seconds(m[1], m[2]) * 1000)),
  ],
  [
    new RegExp(String.raw`remind me (?:to|about|that) (.+?) (?:in|after) ${SPAN}`, 'i'),
    (m, now) => reminder(m[1], new Date(now.getTime() + seconds(m[2], m[3]) * 1000)),
  ],
  [/remind me (?:to|about|that) (.+?) at ([\d:. ]+(?:[ap]\.?m\.?)?|noon|midnight)/i, (m, now) => reminder(m[1], nextClock(m[2], now))],
  [/(?:set (?:the |my )?)?(?:screen )?brightness (?:to |at )?(\d{1,3})\s*(?:%|percent)?/i, (m) => ({ name: 'phone_brightness', args: { level: Number(m[1]) } })],
  [
    /(?:what(?:'?s| is) (?:using|draining|eating|killing)(?: up)? (?:all )?|(?:what|which) apps? (?:is |are |do )?(?:us(?:e|es|ing)|drain(?:ing|s)?|eat(?:ing|s)?)(?: up)?(?: the)?(?: most)?(?: of)? )(?:my |the )?(?:phone'?s? )?(battery|power|memory|ram|processor|cpu)(?: the most)?/i,
    (m) => speed(m[1]),
  ],
  [/why (?:is|does) (?:my |the )?battery (?:drain(?:ing)?|dying|die|going down|go down|run out|running out)(?: so)?(?: (?:fast|quick(?:ly)?))?|(?:my |phone )?battery (?:usage|use)/i, () => speed('battery')],
  [
    /why(?:'?s| is) (?:my |the |this )?(?:phone|mobile) (?:so |being |getting |running )*(?:slow|hot|lagging|laggy|warm)|what(?:'?s| is) slowing (?:down )?(?:my |the |this )?(?:phone|mobile)(?: down)?|(?:speed up|boost|optimi[sz]e) (?:my |the |this )?(?:phone|mobile)|(?:speed|make) (?:my |the |this )?(?:phone|mobile) (?:up|faster)/i,
    () => speed('cpu'),
  ],
  [/(?:boost|clear|clean|free|empty)(?: up)? (?:some |more )?(?:my |the )?(?:phone )?(?:ram|memory)|(?:what|which) apps are (?:running|open)(?: in the background)?/i, () => speed('ram')],
  [
    /(?:what(?:'?s| is) (?:my |the )?battery(?: level| status| percentage)?|how much battery (?:do i have|is left|have i got)(?: left)?|(?:my )?battery(?: level| status| percentage)?)/i,
    () => ({ name: 'phone_status', args: {} }),
  ],
  [
    /(?:clean|tidy)(?: up)? (?:my |the |this )?(?:phone|mobile|storage)|(?:free|clear)(?: up)? (?:some |more )?(?:space|storage|junk)|(?:find|delete|remove) (?:my |the )?(?:junk|duplicates?|duplicate (?:files|photos|pictures|images|videos))(?: files)?/i,
    () => ({ name: 'phone_clean', args: {} }),
  ],
  [
    /what(?:'?s| is) (?:filling|using|taking)(?: up)? (?:all )?(?:my |the )?(?:phone|storage|space)(?: up)?|how much (?:free )?(?:space|storage) (?:do i have|is left|is free|have i got)(?: left)?|(?:(?:check|show) )?(?:my )?(?:phone )?storage/i,
    () => ({ name: 'phone_storage', args: {} }),
  ],
  [/(?:(?:show|find|list)(?: me)? |which )?(?:my |the )?(?:unused apps|apps (?:do )?(?:i )?(?:don'?t|never|not) use)/i, () => ({ name: 'phone_apps', args: { action: 'list', sort: 'unused' } })],
  [/uninstall (?:the )?(?!(?:it|this|that|these|those|them|an?|some|my)\b)(?!.*\b(?:pc|laptop|computer|windows)\b)([\p{L}\p{M}\p{N} .'&+-]{1,40}?)(?: app)?/iu, (m) => ({ name: 'phone_apps', args: { action: 'uninstall', name: m[1].trim() } })],
  [/(?:clear|empty|clean|delete)(?: up)? (?:all )?(?:(?:of )?(?:my |the ))?(?:apps?'? |phone )?caches?(?: files)?/i, () => ({ name: 'phone_clear_caches', args: {} })],
  // Only for an app that is really there, so "close the door" goes to the brain. Not "stop": that may mean the music.
  [new RegExp(String.raw`(?:(?:force[ -]?)(?:stop|close)|close|kill) (?:the )?${NAME}`, 'iu'), (m, _, installed) => app('stop', m[1], installed)],
  [new RegExp(String.raw`(unfreeze|freeze) (?:the )?${NAME}`, 'iu'), (m, _, installed) => app(m[1].toLowerCase(), m[2], installed)],
  [
    new RegExp(String.raw`(?:(?:stop|don'?t let) (?:the )?${NAME} (?:from )?run(?:ning)?|(?:limit|restrict) (?:the )?${NAME})(?: in the background)?`, 'iu'),
    (m, _, installed) => app('limit', m[1] ?? m[2], installed),
  ],
  [new RegExp(String.raw`(?:let|allow) (?:the )?${NAME} (?:to )?run in the background`, 'iu'), (m, _, installed) => app('unlimit', m[1], installed)],
  [/(?:google|(?:search|look)(?: up)?(?: the web| the internet| google| online)?(?: for)?|look up) (?!for\b|(?:my|in|on|at|through)\b)(.{2,120})/i, (m) => ({ name: 'phone_web_search', args: { query: m[1].trim() } })],
  // At most three words, so "call the bank and ask about my card" is left to the brain.
  [/(?:call|dial|phone|ring) (?!(?:me|it|this|that|a|an|the|him|her|them)\b)([\p{L}\p{M}.'-]+(?: [\p{L}\p{M}.'-]+){0,2}|\+?[\d ()-]{3,20})/iu, (m) => ({ name: 'phone_call', args: { to: m[1].trim() } })],
];

function speed(word: string): Command {
  const part = /^(?:battery|power)$/i.test(word) ? 'battery' : /^(?:memory|ram)$/i.test(word) ? 'memory' : 'processor';
  return { name: 'phone_speed', args: { part } };
}

function alarm(at: Date | null, label = ''): Command | null {
  return at && { name: 'phone_alarm', args: { hour: at.getHours(), minute: at.getMinutes(), label: label.trim() } };
}

/** The phone command *said* is, or null when it is for the brain. */
/** *installed* tells whether the phone has an app by that name. */
export function parseCommand(said: string, now = new Date(), installed: (app: string) => boolean = () => false): Command | null {
  const text = said.trim().replace(FILLER, '').replace(ON_PHONE, '').trim();
  for (const [pattern, act] of RULES) {
    const m = text.match(new RegExp(`^(?:${pattern.source})$`, pattern.flags));
    const command = m && act(m, now, installed);
    if (command) return command;
  }
  return null;
}
