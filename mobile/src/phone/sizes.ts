/** Sizes, ages and picks for Phone care. No React or native code here, so it can be tested. */
import type { App, AppAction, Blocks, BuiltIn, ControlState, Done, Found, Kind, Overview, Part, Permission, Use, Using } from './care';

/** Like Android's own settings: 1 GB is 1000 MB. */
export function size(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = Math.max(0, bytes);
  let u = 0;
  while (n >= 999.5 && u < units.length - 1) {
    n /= 1000;
    u++;
  }
  return `${n < 10 && u > 1 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)} ${units[u]}`;
}

/** The module's own words, without Expo's "Call to function … rejected" around them. */
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('Caused by: ').at(-1)!.trim();

export function ago(then: number, now = Date.now()): string {
  const days = Math.floor((now - then) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30.4)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}

/** Only leftovers of unfinished work are ticked for the owner; they choose everything else. */
export const picked = (found: Found[]) => new Set(found.filter((f) => f.kinds.includes('junk')).map((f) => f.id));

/** The files of one kind, largest first; copies next to each other, the one that stays on top. */
export function ofKind(found: Found[], kind: Kind): Found[] {
  const some = found.filter((f) => f.kinds.includes(kind));
  return kind === 'duplicate'
    ? some.sort((a, b) => b.size - a.size || a.group - b.group || Number(b.keep) - Number(a.keep))
    : some.sort((a, b) => b.size - a.size);
}

/** What "select all" ticks: never the copy that stays. */
export const choosable = (found: Found[], kind: Kind) => ofKind(found, kind).filter((f) => kind !== 'duplicate' || !f.keep);

/** What is left to show once *gone* has been moved away. A file whose copies are all gone is no duplicate any more. */
export function without(found: Found[], gone: Set<number>): Found[] {
  const left = found.filter((f) => !gone.has(f.id));
  const groups = new Map<number, Found[]>();
  for (const f of left) if (f.group) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
  return left.flatMap((f) => {
    const group = groups.get(f.group) ?? [];
    if (!f.group || (group.length > 1 && group.some((x) => x.keep))) return [f];
    if (group.length > 1) return [{ ...f, keep: f === group[0] }];
    const kinds = f.kinds.filter((k) => k !== 'duplicate');
    return kinds.length ? [{ ...f, kinds, group: 0, keep: false }] : [];
  });
}

export type Sort = 'size' | 'unused' | 'name' | 'frozen';
const DAY = 86_400_000;
export const unusedFor = (a: App, now = Date.now()) => now - Math.max(a.lastUsed ?? 0, a.installedAt ?? 0);
export function sortApps(apps: App[], by: Sort, now = Date.now()): App[] {
  const name = (a: App, b: App) => a.name.localeCompare(b.name);
  if (by === 'size') return [...apps].sort((a, b) => (b.size ?? -1) - (a.size ?? -1) || name(a, b));
  if (by === 'name') return [...apps].sort(name);
  if (by === 'frozen') return apps.filter((a) => a.frozen).sort(name);
  // Only apps that could be uninstalled, and only when Android told us about use at all.
  if (!apps.some((a) => a.lastUsed)) return [];
  return apps.filter((a) => !a.system && unusedFor(a, now) > 30 * DAY).sort((a, b) => unusedFor(b, now) - unusedFor(a, now));
}

/** One plain sentence about the most important thing, or that all is well. */
export function advice(o: Overview): string {
  const free = o.storageFree / o.storageTotal;
  if (o.hot) return 'Your phone is hot, so it is slowing itself down. Let it cool.';
  if (free < 0.1) return `Only ${size(o.storageFree)} is free. A nearly full phone gets slow, so clearing space will help.`;
  if (o.ramLow) return 'Memory is low right now. Apps you rarely use may be running: look under Apps, Unused.';
  return free < 0.2 ? `${size(o.storageFree)} is free. Worth a clean before it gets slow.` : `${size(o.storageFree)} is free. Storage is not slowing this phone down.`;
}

/** Less than this, and Android has to close apps that are still in use. */
const tight = (o: Overview) => o.ramLow || o.ramFree / o.ramTotal < 0.1;

/** Everything about the phone as a whole that slows it down now. Empty: nothing found. Next to the verdict on memory, memory is left out. */
export function slowing(o: Overview, next: Part = 'processor'): string[] {
  return [
    o.hot ? 'Your phone is hot, so it slows itself down. Let it cool, and take it off the charger.' : '',
    o.storageFree / o.storageTotal < 0.1 ? `Only ${size(o.storageFree)} of storage is free. A nearly full phone gets slow: Phone care can help you clear some.` : '',
    tight(o) && next !== 'memory' ? `Only ${size(o.ramFree)} of memory is free. Android keeps closing apps and loading them again.` : '',
    o.saver ? 'Battery saver is on. It slows the phone down to make the battery last.' : '',
    o.upHours > 24 * 30 ? `Your phone has been on for ${Math.round(o.upHours / 24)} days. A restart ends whatever got stuck.` : '',
  ].filter(Boolean);
}

export function lasting(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'less than a minute';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'}`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `${Math.round(min / 1440)} days`;
}
const percent = (n: number) => (n < 1 ? 'less than 1%' : `${Math.round(n)}%`);

/** How much one app uses, as its line in the list. */
export function used(part: Part, u: Use): string {
  if (part === 'processor') return `${percent(u.value)} of the processor`;
  if (part === 'memory') return u.ready >= u.value * 0.99 ? `${size(u.value)}, kept ready` : u.ready > u.value * 0.1 ? `${size(u.value)}, ${size(u.ready)} of it kept ready` : size(u.value);
  return [percent(u.value), u.awake >= 60_000 ? `kept the phone awake for ${lasting(u.awake)}` : ''].filter(Boolean).join(' · ');
}

/** What the figures mean and what helps, without promising more. */
export function verdict(part: Part, use: Using, o: Overview): string {
  const apps = use.apps.filter((u) => u.id);
  const top = apps[0];
  const most = apps.slice(0, 3).map((u) => u.name).join(', ');
  if (part === 'processor') {
    const busy = percent(use.busy ?? 0);
    if (top && top.value >= 10) return `${top.name} is working hard: ${percent(top.value)} of the processor. ${top.stoppable ? 'If it isn’t doing something for you, stop it.' : 'Your phone needs it, and this usually passes by itself.'}`;
    if ((use.busy ?? 0) >= 40) return `The processor is ${busy} busy, mostly with Android itself. That passes by itself, for example after a restart or an update.`;
    return `The processor is ${busy} busy. No app is slowing this phone down right now.`;
  }
  if (part === 'memory') {
    const free = `${size(o.ramFree)} of ${size(o.ramTotal)} is free.`;
    return tight(o)
      ? `Only ${free} Closing apps helps for a moment; uninstalling or freezing the big ones you can do without helps for good.${most ? ` The biggest: ${most}.` : ''}`
      : `${free} Memory is not slowing this phone down. Android keeps apps ready in it on purpose: closing them all makes a phone slower, not faster.`;
  }
  const on = use.on ?? 0;
  if (on < 30 * 60_000) return `Only ${lasting(on)} on battery since the last full charge. That is too short to tell much yet.`;
  const since = `In ${lasting(on)} on battery since the last full charge, `;
  const restless = [...apps].sort((a, b) => b.awake - a.awake)[0];
  if (restless && restless.awake >= Math.max(20 * 60_000, on * 0.1)) return `${since}${restless.name} kept your phone awake for ${lasting(restless.awake)} while the screen was off. ${restless.limited ? 'You limited it, so this should get less.' : restless.limitable ? 'That is normal for music or navigation. If it was neither, limiting it saves battery.' : 'It belongs to the phone, so it can’t be limited.'}`;
  if (top && top.value >= 30) return `${since}${top.name} used the most: ${percent(top.value)} of what apps and Android used.`;
  return `${since}no app stands out.${most ? ` The most went to ${most}.` : ''}`;
}

/** Find an app by what someone calls it: the exact name first, then a name that starts with it, then one that has it. */
export function matchApp(apps: App[], said: string): App[] {
  const plain = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const q = plain(said).replace(/^(?:the|my) /, '').replace(/ app$/, '');
  if (!q) return [];
  const tests = [(n: string) => n === q, (n: string) => n.startsWith(`${q} `), (n: string) => ` ${n} `.includes(` ${q} `)];
  for (const test of tests) {
    const hits = apps.filter((a) => test(plain(a.name)));
    if (hits.length) return hits;
  }
  return [];
}

/** What to do next to give Ultron control over apps and switches. *sdk* is Android's API level: 30 is Android 11, 33 is Android 13. */
export function setup(state: ControlState, sdk: number): { title: string; why: string; button: string } | null {
  const again = sdk >= 33 ? 'After a restart it starts itself on a Wi-Fi network you marked “Always allow”.' : sdk >= 30 ? 'It has to be started again after every restart.' : 'On this Android version it has to be started from a computer, once after every restart.';
  switch (state) {
    case 'missing':
      return {
        title: 'Optional: extra control with Shizuku',
        why: `Ultron works without it. With this free app it can also freeze apps, remove built-in ones, take back permissions, and see which app uses the battery. Android gives no other way to do that. No root is needed. ${again} It needs Android’s developer options, and some banking apps won’t open while those are on.`,
        button: 'Get Shizuku',
      };
    case 'stopped':
      return {
        title: 'Start Shizuku',
        why: sdk >= 30 ? `Open it and follow “Start via Wireless debugging”. You need to be on Wi-Fi. ${again}` : `Open it to see how. ${again}`,
        button: 'Open Shizuku',
      };
    case 'old':
      return { title: 'Update Shizuku', why: 'Ultron needs version 13 or newer.', button: 'Update Shizuku' };
    case 'ask':
      return { title: 'Let Ultron use Shizuku', why: 'Shizuku is running. It asks you once whether Ultron may use it.', button: 'Allow' };
    case 'refused':
      return { title: 'Shizuku says no to Ultron', why: 'Switch Ultron on in Shizuku, under “Authorized applications”.', button: 'Open Shizuku' };
    case 'ready':
      return null;
  }
}

/** Android doesn't say what it removed, only how much space there is before and after. */
export const cleared = (freed: number, apps = 0) => {
  const what = apps ? `I cleared the cache of ${apps === 1 ? 'one app' : `${apps} apps`}.` : 'The caches are cleared.';
  return freed > 1e6 ? `${what} That freed ${size(freed)}.` : apps ? what : 'The caches are cleared, but they held almost nothing.';
};
const MOST = 30; // apps at a time: each one takes a few seconds
/** The apps whose cache is worth clearing one by one. */
export const withCache = (apps: App[]) => apps.filter((a) => (a.cache ?? 0) > 1e6 && !a.frozen).sort((a, b) => b.cache! - a.cache!).slice(0, MOST);
export const aboutCaches = (apps: App[]) => ({
  title: `Clear the cache of ${apps.length === 1 ? apps[0].name : `${apps.length} apps`}?`,
  lines: [
    `${size(apps.reduce((n, a) => n + a.cache!, 0))} in all: ${apps.slice(0, 5).map((a) => a.name).join(', ')}${apps.length > 5 ? ' and more' : ''}.`,
    'Accounts, chats, photos and settings stay.',
    `You’ll see Android’s page for each app for a few seconds. To stop, tap Ultron’s button.`,
  ],
  yes: 'Clear',
});

export const did = (action: AppAction, name: string) =>
  ({
    stop: `${name} is stopped.`,
    freeze: `${name} is frozen. Say “unfreeze ${name}” to get it back.`,
    unfreeze: `${name} is back.`,
    limit: `${name} can’t run in the background any more.`,
    unlimit: `${name} may run in the background again.`,
    remove: `${name} is removed. You can put it back under Undo.`,
    restore: `${name} is back.`,
  })[action];

/** Its name on the screen, and in a sentence. */
export const PERMISSION: Record<Permission, [string, string]> = {
  location: ['Location', 'your location'], camera: ['Camera', 'your camera'], microphone: ['Microphone', 'your microphone'], contacts: ['Contacts', 'your contacts'],
  sms: ['Text messages', 'your text messages'], call_log: ['Call history', 'your call history'], phone: ['Phone calls', 'phone calls'], files: ['Photos and files', 'your photos and files'],
  calendar: ['Calendar', 'your calendar'], nearby: ['Nearby devices', 'nearby devices'], activity: ['Physical activity', 'your physical activity'], body: ['Body sensors', 'your body sensors'],
  notifications: ['Notifications', 'notifications'],
};

const KINDS_OF_CHANGE: Partial<Record<Done['what'], string>> = {
  freeze: 'frozen', unfreeze: 'frozen', remove: 'here', restore: 'here', limit: 'limited', unlimit: 'limited', block: 'online', unblock: 'online', grant: 'may', revoke: 'may',
};
/** The changes to apps that still stand, newest first: putting something back ends the one before it. */
export function undoable(past: Done[]): Done[] {
  const seen = new Set<string>();
  return past.filter((d) => {
    const kind = KINDS_OF_CHANGE[d.what];
    if (!kind || !d.app) return false;
    const key = [d.app, kind, ...[...d.permissions].sort()].join(' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return ['freeze', 'remove', 'limit', 'block', 'revoke'].includes(d.what);
  });
}

/** What the owner should know before an app loses its internet. */
export const beforeBlock = (b: Blocks) => [
  ...(b.asks ? ['Android asks about a VPN first, and warns that it can watch traffic. Ultron’s doesn’t: it leads nowhere, and only for the apps you block.'] : []),
  ...(b.otherVpn ? ['It replaces the VPN you have on now. Android allows only one.'] : []),
];

/** The list's words without the web addresses in them, which can't be tapped. */
export const plain = (about: string) => about.replace(/\s*\(?\bhttps?:\/\/[^\s)]+\)?/g, '').replace(/\n{2,}/g, '\n').trim();

export type Shelf = 'safe' | 'careful' | 'off';
export const shelf = (apps: BuiltIn[], which: Shelf) =>
  apps.filter((a) => (a.state !== 'on' ? which === 'off' : which === (a.safe ? 'safe' : 'careful'))).sort((a, b) => a.name.localeCompare(b.name));
