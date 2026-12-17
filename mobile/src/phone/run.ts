/**
 * Does on the phone what Ultron asks for. Two rules hold for every tool:
 * it must be switched on in Settings, and anything that changes or deletes the
 * owner's data is shown to them first, worded here from the actual values and
 * never by the AI model. Calls and messages are only prepared; the person sends.
 */
import * as Battery from 'expo-battery';
import * as Brightness from 'expo-brightness';
import * as Calendar from 'expo-calendar/legacy'; // the new API does not run in Expo Go
import * as Clipboard from 'expo-clipboard';
import { Contact, ContactField, requestPermissionsAsync as askContacts } from 'expo-contacts';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import * as SMS from 'expo-sms';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';
import { SETTINGS_PAGES, findApp } from './apps';
import { asking, block as setOnline, canUseApps, care, reachOn, type AppAction, type Part, type Permission, type PhoneButton, type Switch } from './care';
import { PERMISSION, aboutCaches, advice, ago, beforeBlock, cleared, did, matchApp, reason, size, slowing, sortApps, unusedFor, used, verdict, withCache, type Sort } from './sizes';
import { BUTTONS, SWITCHES, allowed, parseStamp, stamp, type Access, type Args } from './commands';
import { firstVideo, searchLink, videoSearch, watch, type Video } from './play';
import { ACTIONS, type Action, type Screen } from './screen';

/** What the owner sees before something changes. */
export type Question = { title: string; lines: string[]; yes: string; danger?: boolean; /** a second yes, that also counts for the next times, for this app */ always?: string; app?: string };
export type Ask = (q: Question) => Promise<boolean>;
/** *say* is a finished sentence for the owner; *data* is for the AI model. */
export type Result = { ok: boolean; say: string; data?: unknown; /** a screen to open */ show?: 'care' | 'built_in' | 'speed' | 'reach' };

/** A problem to tell the owner about, in plain words. */
class Problem extends Error {}

const android = Platform.OS === 'android';
const DAY = 24 * 3600_000;

const text = (v: unknown, max = 500) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const whole = (v: unknown, min: number, max: number, what: string) => {
  const n = Math.round(Number(v));
  if (v === null || v === '' || !Number.isFinite(n) || n < min || n > max) throw new Problem(`I need ${what} between ${min} and ${max}.`);
  return n;
};
const nice = (d: Date) =>
  `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
const line = (label: string, value: string) => (value ? [`${label}: ${value}`] : []);
const declined = (what: string): Result => ({ ok: false, say: `Okay, I left ${what} as it was.`, data: 'The user said no. Nothing was changed.' });

async function permit(ask: () => Promise<{ granted: boolean }>, what: string) {
  if (!(await asking(ask)).granted) throw new Problem(`I'm not allowed to use ${what}. You can allow it in your phone's settings, under Ultron.`);
}

/** Start another screen. Its promise ends only when the person comes back, so just wait for a refusal. */
async function leave(start: Promise<unknown>) {
  start.catch(() => undefined);
  await Promise.race([start, new Promise((done) => setTimeout(done, 800))]);
}

async function openUrl(url: string, failed: string) {
  try {
    await Linking.openURL(url);
  } catch {
    throw new Problem(failed);
  }
}

// -- contacts ---------------------------------------------------------------------

const FIELDS = [
  ContactField.FULL_NAME, ContactField.GIVEN_NAME, ContactField.FAMILY_NAME, ContactField.COMPANY, ContactField.PHONES, ContactField.EMAILS,
] as const;
const contactsPermission = () => permit(askContacts, 'your contacts');
const find = (name: string, limit: number) => Contact.getAllDetails(FIELDS, { name, limit });
type Found = Awaited<ReturnType<typeof find>>[number];

const brief = (c: Found) => ({
  id: c.id,
  name: c.fullName ?? '',
  phones: (c.phones ?? []).map((p) => p.number ?? ''),
  emails: (c.emails ?? []).map((e) => e.address ?? ''),
  company: c.company ?? '',
});

/** Which of several numbers (or addresses) to replace; undefined means add one. */
function replaced<T extends { id: string }>(all: T[], value: (x: T) => string, old: string, what: string): T | undefined {
  const same = (a: string, b: string) => a.replace(/[^\w@.]/g, '').toLowerCase() === b.replace(/[^\w@.]/g, '').toLowerCase();
  if (old) {
    const hit = all.find((x) => same(value(x), old));
    if (!hit) throw new Problem(`That contact has no ${what} ${old}.`);
    return hit;
  }
  if (all.length > 1) throw new Problem(`That contact has several: ${all.map(value).join(', ')}. Which ${what} should I replace?`);
  return all[0];
}

async function contacts(a: Args, ask: Ask): Promise<Result> {
  await contactsPermission();
  const [first, last, phone, email, company] = [a.first_name, a.last_name, a.phone, a.email, a.company].map((v) => text(v, 120));
  if (a.action === 'search') {
    const query = text(a.query, 80);
    if (!query) throw new Problem('Whose contact should I look for?');
    const found = (await find(query, 20)).map(brief);
    return { ok: true, say: found.length ? `I found ${found.map((c) => c.name).join(', ')}.` : `I found nobody called ${query}.`, data: found };
  }
  if (a.action === 'create') {
    if (!first && !last && !company) throw new Problem('What is the contact’s name?');
    const name = [first, last].filter(Boolean).join(' ') || company;
    const yes = await ask({ title: 'Save this contact?', lines: [name, ...line('Phone', phone), ...line('Email', email), ...(name === company ? [] : line('Company', company))], yes: 'Save' });
    if (!yes) return declined('your contacts');
    const made = await Contact.create({
      ...(first ? { givenName: first } : {}),
      ...(last ? { familyName: last } : {}),
      ...(company ? { company } : {}),
      ...(phone ? { phones: [{ label: 'mobile', number: phone }] } : {}),
      ...(email ? { emails: [{ label: 'home', address: email }] } : {}),
    });
    return { ok: true, say: `Saved ${name}.`, data: { id: made.id } };
  }

  const id = text(a.id, 200);
  if (!id) throw new Problem('I need to look that contact up first.');
  const contact = new Contact(id);
  const now = await contact.getDetails(FIELDS).catch(() => {
    throw new Problem('I could not find that contact any more.');
  });
  const name = now.fullName || 'this contact';

  if (a.action === 'delete') {
    const b = brief({ ...now, id } as Found);
    if (!(await ask({ title: `Delete ${name}?`, lines: [...b.phones, ...b.emails, 'This can’t be undone here.'], yes: 'Delete', danger: true }))) return declined(name);
    await contact.delete();
    return { ok: true, say: `Deleted ${name}.` };
  }
  if (a.action !== 'update') throw new Problem('I don’t know how to do that with contacts.');

  const oldPhone = phone ? replaced(now.phones ?? [], (p) => p.number ?? '', text(a.old_phone, 60), 'number') : undefined;
  const oldEmail = email ? replaced(now.emails ?? [], (e) => e.address ?? '', text(a.old_email, 120), 'address') : undefined;
  const was = (label: string, old: string | null | undefined, next: string) => (next ? [`${label}: ${old ? `${old} → ` : ''}${next}`] : []);
  const lines = [
    ...was('First name', now.givenName, first), ...was('Last name', now.familyName, last), ...was('Company', now.company, company),
    ...was('Phone', oldPhone?.number, phone), ...was('Email', oldEmail?.address, email),
  ];
  if (!lines.length) throw new Problem(`What should change about ${name}?`);
  if (!(await ask({ title: `Change ${name}?`, lines, yes: 'Change' }))) return declined(name);
  // Only these fields are written. (The older update call in expo-contacts rewrites the rest and can lose data.)
  if (first || last || company) {
    await contact.patch({ ...(first ? { givenName: first } : {}), ...(last ? { familyName: last } : {}), ...(company ? { company } : {}) });
  }
  if (phone) await (oldPhone ? contact.updatePhone({ ...oldPhone, number: phone }) : contact.addPhone({ label: 'mobile', number: phone }));
  if (email) await (oldEmail ? contact.updateEmail({ ...oldEmail, address: email }) : contact.addEmail({ label: 'home', address: email }));
  return { ok: true, say: `Updated ${name}.` };
}

/** A phone number or address as given, or the one saved for that name. */
async function reach(to: string, kind: 'phone' | 'email', access: Access): Promise<{ value: string; who: string }> {
  if (!to) throw new Problem('Who is it for?');
  if (kind === 'email' ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) : /^\+?[\d\s().*#-]{3,24}$/.test(to)) return { value: to, who: to };
  if (!access.contacts) throw new Problem('Contacts are switched off for me in Settings, so I need the number itself.');
  await contactsPermission();
  const all = await find(to, 20);
  const exact = all.filter((c) => (c.fullName ?? '').toLowerCase() === to.toLowerCase());
  const numbers = (c: (typeof all)[number]) => (kind === 'email' ? (c.emails ?? []).map((e) => e.address ?? '') : (c.phones ?? []).map((p) => (p.number ?? '').replace(/\D/g, '').slice(-10)));
  // The same person, saved twice, is no reason to ask.
  const matches = (exact.length ? exact : all).filter((c, i, l) => i === l.findIndex((o) => o.fullName === c.fullName && numbers(o).join() === numbers(c).join()));
  if (!matches.length) throw new Problem(`I couldn’t find ${to} in your contacts.`);
  if (matches.length > 1) throw new Problem(`I found ${matches.slice(0, 6).map((c) => [c.fullName, matches.filter((o) => o.fullName === c.fullName).length > 1 && numbers(c)[0]].filter(Boolean).join(' ')).join(', ')}. Which one?`);
  const c = matches[0];
  const phones = c.phones ?? [];
  const value = kind === 'email' ? c.emails?.[0]?.address : (phones.find((p) => /mobile|main|iphone/i.test(p.label ?? '')) ?? phones[0])?.number;
  if (!value) throw new Problem(`${c.fullName} has no ${kind === 'email' ? 'email address' : 'number'} saved.`);
  return { value, who: c.fullName || to };
}

// -- calendar ----------------------------------------------------------------------

const eventBrief = (e: Calendar.Event) => ({
  id: e.id,
  title: e.title,
  start: stamp(new Date(e.startDate)),
  end: stamp(new Date(e.endDate)),
  ...(e.allDay ? { all_day: true } : {}),
  ...(e.location ? { location: e.location } : {}),
  ...(e.notes ? { notes: e.notes.slice(0, 300) } : {}),
  ...(e.recurrenceRule ? { repeats: true } : {}),
});

async function calendar(a: Args, ask: Ask): Promise<Result> {
  await permit(Calendar.requestCalendarPermissionsAsync, 'your calendar');
  const when = (v: unknown, what: string) => {
    if (v === undefined || v === null || v === '') return null;
    const d = parseStamp(v);
    if (!d) throw new Problem(`I didn’t understand the ${what} time.`);
    return d;
  };
  const start = when(a.start, 'start');
  const end = when(a.end, 'end');
  const [title, place, notes] = [text(a.title, 200), text(a.location, 200), text(a.notes, 1000)];

  if (a.action === 'list') {
    const from = start ?? new Date();
    const days = a.days === undefined || a.days === null ? 7 : whole(a.days, 1, 366, 'a number of days');
    const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    if (!calendars.length) return { ok: true, say: 'This phone has no calendars.', data: [] };
    const events = await Calendar.getEventsAsync(calendars.map((c) => c.id), from, new Date(from.getTime() + days * DAY));
    events.sort((x, y) => new Date(x.startDate).getTime() - new Date(y.startDate).getTime());
    return { ok: true, say: events.length ? `You have ${events.length} events.` : 'Nothing is planned.', data: events.slice(0, 60).map(eventBrief) };
  }

  if (a.action === 'create') {
    if (!title) throw new Problem('What should the event be called?');
    if (!start) throw new Problem('When should it start?');
    const until = end ?? new Date(start.getTime() + 3600_000);
    if (until <= start) throw new Problem('It would end before it starts.');
    const into = Platform.OS === 'ios' ? await Calendar.getDefaultCalendarAsync() : await writable();
    const yes = await ask({
      title: 'Add to your calendar?',
      lines: [title, `${nice(start)} to ${nice(until)}`, ...line('Where', place), ...line('Notes', notes), `Calendar: ${into.title}`],
      yes: 'Add',
    });
    if (!yes) return declined('your calendar');
    const id = await Calendar.createEventAsync(into.id, {
      title, startDate: start, endDate: until, location: place || undefined, notes: notes || undefined, alarms: [{ relativeOffset: -15 }],
    });
    return { ok: true, say: `Added ${title} for ${nice(start)}.`, data: { id } };
  }

  const id = text(a.id, 200);
  if (!id) throw new Problem('I need to look that event up first.');
  const now = await Calendar.getEventAsync(id).catch(() => null);
  if (!now) throw new Problem('I could not find that event any more.');
  const oldStart = new Date(now.startDate);
  const oldEnd = new Date(now.endDate);
  // Which days of a repeating event change is a choice only the calendar app asks about.
  if (now.recurrenceRule) throw new Problem(`${now.title} repeats, so change it in your calendar app, where you can pick which days.`);

  if (a.action === 'delete') {
    if (!(await ask({ title: `Delete “${now.title}”?`, lines: [nice(oldStart), ...line('Where', now.location ?? '')], yes: 'Delete', danger: true }))) return declined(now.title);
    await Calendar.deleteEventAsync(id);
    return { ok: true, say: `Deleted ${now.title}.` };
  }
  if (a.action !== 'update') throw new Problem('I don’t know how to do that with the calendar.');

  const from = start ?? oldStart;
  // Moving only the start keeps the event's length.
  const until = end ?? (start ? new Date(from.getTime() + (oldEnd.getTime() - oldStart.getTime())) : oldEnd);
  if (until <= from) throw new Problem('It would end before it starts.');
  const lines = [
    ...(title ? [`Title: ${now.title} → ${title}`] : []),
    ...(start || end ? [`When: ${nice(oldStart)} → ${nice(from)} to ${nice(until)}`] : []),
    ...(place ? [`Where: ${now.location ? `${now.location} → ` : ''}${place}`] : []),
    ...(notes ? [`Notes: ${notes}`] : []),
  ];
  if (!lines.length) throw new Problem(`What should change about ${now.title}?`);
  if (!(await ask({ title: `Change “${now.title}”?`, lines, yes: 'Change' }))) return declined(now.title);
  // Everything is sent back, because fields left out (alerts, notes, all-day) would be cleared.
  await Calendar.updateEventAsync(id, {
    title: title || now.title,
    startDate: from,
    endDate: until,
    location: place || now.location,
    notes: notes || now.notes,
    allDay: start || end ? false : now.allDay,
    alarms: now.alarms ?? [],
    availability: now.availability,
    ...(now.timeZone ? { timeZone: now.timeZone } : {}),
    ...(now.url ? { url: now.url } : {}),
  });
  return { ok: true, say: `Updated ${title || now.title}.` };
}

async function writable(): Promise<Calendar.Calendar> {
  const all = (await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT)).filter((c) => c.allowsModifications);
  const best = all.find((c) => c.isPrimary) ?? all[0];
  if (!best) throw new Problem('This phone has no calendar I can add to. Sign in to one in your calendar app first.');
  return best;
}

// -- alarms, timers, reminders ------------------------------------------------------

/** Loaded on first use: it warns at start-up in Expo Go. */
async function notifications() {
  const N = await import('expo-notifications');
  N.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  if (android) await N.setNotificationChannelAsync('reminders', { name: 'Reminders', importance: N.AndroidImportance.HIGH });
  await permit(N.requestPermissionsAsync, 'notifications');
  return N;
}

async function remind(words: string, at: Date): Promise<string> {
  if (at.getTime() < Date.now() + 1000) throw new Problem('That time has already passed.');
  const N = await notifications();
  return N.scheduleNotificationAsync({
    content: { title: words, body: 'Reminder from Ultron', sound: true, data: { ultron: 'reminder', due: at.getTime() } },
    trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: at, channelId: 'reminders' },
  });
}

export type PhoneReminder = { id: string; text: string; due: number };

export async function listReminders(): Promise<PhoneReminder[]> {
  const N = await notifications();
  return (await N.getAllScheduledNotificationsAsync())
    .filter((n) => n.content.data?.ultron === 'reminder')
    .map((n) => ({ id: n.identifier, text: n.content.title ?? '', due: Number(n.content.data?.due) }))
    .sort((x, y) => x.due - y.due);
}

async function reminders(a: Args, ask: Ask): Promise<Result> {
  if (a.action === 'create') {
    const words = text(a.text, 200);
    const at = parseStamp(a.at);
    if (!words) throw new Problem('What should I remind you about?');
    if (!at) throw new Problem('When should I remind you?');
    const id = await remind(words, at);
    return { ok: true, say: `I’ll remind you to ${words}, ${nice(at)}.`, data: { id } };
  }
  const all = await listReminders();
  if (a.action === 'list') {
    return {
      ok: true,
      say: all.length ? `You have ${all.length} reminders.` : 'No reminders on this phone.',
      data: all.map((r) => ({ id: r.id, text: r.text, at: stamp(new Date(r.due)) })),
    };
  }
  if (a.action !== 'delete') throw new Problem('I don’t know how to do that with reminders.');
  const one = all.find((r) => r.id === a.id);
  if (!one) throw new Problem('I could not find that reminder.');
  if (!(await ask({ title: 'Delete this reminder?', lines: [one.text, nice(new Date(one.due))], yes: 'Delete', danger: true }))) return declined('the reminder');
  await (await notifications()).cancelScheduledNotificationAsync(one.id);
  return { ok: true, say: 'Reminder deleted.' };
}

const EXTRA = 'android.intent.extra.alarm.';

async function alarm(a: Args): Promise<Result> {
  const hour = whole(a.hour, 0, 23, 'an hour');
  const minute = whole(a.minute ?? 0, 0, 59, 'minutes');
  const label = text(a.label, 80);
  const at = new Date();
  at.setHours(hour, minute, 0, 0);
  if (at.getTime() <= Date.now()) at.setTime(at.getTime() + DAY);
  if (!android) {
    await remind(label || 'Alarm', at);
    return { ok: true, say: `iPhones don’t let me set a real alarm, so I’ll send you a notification at ${nice(at)}. It won’t ring in silent mode.` };
  }
  try {
    await needCare().openPage('android.intent.action.SET_ALARM', { [`${EXTRA}HOUR`]: hour, [`${EXTRA}MINUTES`]: minute, [`${EXTRA}SKIP_UI`]: true, ...(label ? { [`${EXTRA}MESSAGE`]: label } : {}) });
  } catch {
    throw new Problem('Your clock app didn’t accept the alarm.');
  }
  return { ok: true, say: `Alarm set for ${nice(at)}.` };
}

async function timer(a: Args): Promise<Result> {
  const length = whole(a.seconds, 1, 86400, 'a number of seconds');
  const label = text(a.label, 80);
  const [h, m, s] = [Math.floor(length / 3600), Math.floor((length % 3600) / 60), length % 60];
  const spoken = [[h, 'hour'], [m, 'minute'], [s, 'second']].filter(([n]) => n).map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`).join(' ');
  if (!android) {
    await remind(label || `${spoken} timer is done`, new Date(Date.now() + Math.max(2, length) * 1000));
    return { ok: true, say: `I’ll send you a notification in ${spoken}.` };
  }
  try {
    await needCare().openPage('android.intent.action.SET_TIMER', { [`${EXTRA}LENGTH`]: length, [`${EXTRA}SKIP_UI`]: true, ...(label ? { [`${EXTRA}MESSAGE`]: label } : {}) });
  } catch {
    throw new Problem('Your clock app didn’t accept the timer.');
  }
  return { ok: true, say: `Timer started for ${spoken}.` };
}

// -- apps, settings, screen ----------------------------------------------------------

const ONLY_OPEN = 'The app is open. Nothing was played, searched or pressed in it.';
/** One switch in Android's settings gives Ultron its way into other apps. */
const NEEDS_REACH: Result = {
  ok: false, show: 'reach', say: 'For that I need one switch in your phone’s settings. This page shows how.',
  data: 'Nothing was done. A page in Ultron shows the user how to switch on “Ultron” under Accessibility.',
};
const SWITCH_NAME: Record<Switch, string> = {
  wifi: 'Wi-Fi', bluetooth: 'Bluetooth', mobile_data: 'Mobile data', location: 'Location', airplane_mode: 'Airplane mode', battery_saver: 'Battery saver', dark_mode: 'Dark mode', flashlight: 'The flashlight',
};

async function openApp(a: Args): Promise<Result> {
  const name = text(a.name, 60);
  if (!name) throw new Problem('Which app?');
  const app = findApp(name);
  const all = (await care?.apps(false).catch(() => null)) ?? null;
  const here = matchApp(all ?? [], name);
  if (here[0]?.frozen) throw new Problem(`${here[0].name} is frozen. Say “unfreeze ${here[0].name}” first.`);
  if (Platform.OS === 'ios') {
    if (!app?.ios) throw new Problem(`iPhones don’t let me open ${name}.`);
    await openUrl(app.ios, `I couldn’t open ${name}. It may not be installed.`);
    return { ok: true, say: `Opening ${name}.` };
  }
  for (const id of app?.android ?? []) {
    try {
      IntentLauncher.openApplication(id);
      return { ok: true, say: `Opening ${name}.`, data: ONLY_OPEN };
    } catch {
      /* not this one: try the next maker's app */
    }
  }
  // Any other app on this phone, by the name under its icon.
  const opens = here.find((x) => x.opens);
  if (opens) {
    IntentLauncher.openApplication(opens.id);
    return { ok: true, say: `Opening ${opens.name}.`, data: ONLY_OPEN };
  }
  if (all?.length) {
    return {
      ok: false, say: `I can’t find an app called ${name} on this phone.`,
      data: `Nothing was opened.${canUseApps ? ` If ${name} is something inside an app, such as a page, a person or a button, use phone_use_app: 'look' for the app in front, or 'open' for another.` : ''} Only if the user wants to install it: phone_search_in_app with the Play Store.`,
    };
  }
  await openUrl(`market://search?q=${encodeURIComponent(name)}&c=apps`, `I couldn’t find ${name} on this phone.`);
  return { ok: true, say: `I looked ${name} up in the Play Store. If it’s installed, tap Open there.` };
}

async function openSettings(a: Args): Promise<Result> {
  const page = SETTINGS_PAGES[Object.hasOwn(SETTINGS_PAGES, text(a.page)) ? text(a.page) : 'main'];
  const own = page === SETTINGS_PAGES.ultron;
  if (Platform.OS === 'ios' || own) {
    await Linking.openSettings();
    return own
      ? { ok: true, say: 'These are my permissions.' }
      : { ok: true, say: `iPhones only let me open my own settings page. Go back once from there to find ${page.name}.` };
  }
  for (const action of [...page.android, 'android.settings.SETTINGS']) {
    try {
      await needCare().openPage(action, {});
      const there = action === 'android.settings.SETTINGS' && page.android.length ? 'the main settings page' : page.name;
      // Android keeps these switches for the person.
      return { ok: true, say: a.flip ? `Here is ${there}: tap the switch.` : `Here is ${there}.` };
    } catch {
      /* this phone lacks that page */
    }
  }
  throw new Problem('I couldn’t open the settings.');
}

/** Flipped by Ultron itself, or else the owner does it on Android's own page. */
async function flipSwitch(a: Args): Promise<Result> {
  const what = text(a.what) as Switch;
  if (!SWITCHES.includes(what) || typeof a.on !== 'boolean') throw new Problem('Which switch, and on or off?');
  if (what === 'dark_mode' && Number(Platform.Version) < 29) return { ok: false, say: 'Your Android version has no dark mode for the whole phone. That came with Android 10.' };
  const theirs = async (why: string): Promise<Result> => {
    const r = await openSettings({ page: what === 'dark_mode' ? 'display' : what, flip: true });
    return { ...r, data: `NOT changed yet: the user has to tap the switch. ${why}` };
  };
  if (what !== 'flashlight' && (await care?.isDone(`${what}_${a.on ? 'on' : 'off'}`).catch(() => null))) return { ok: true, say: `${SWITCH_NAME[what]} is already ${a.on ? 'on' : 'off'}.` };
  const alone = what === 'flashlight' || (Number(Platform.Version) < 29 && (what === 'wifi' || what === 'bluetooth'));
  if (!care || !(alone || (await reachOn()) || (await care.controlState()) === 'ready')) {
    return theirs('Ultron can do it itself once “Work in my apps” is on in its settings.');
  }
  // From Android 14 on, this switch is hidden from every app but the owner's own finger.
  if (what === 'airplane_mode' && Number(Platform.Version) >= 34 && (await care.controlState()) !== 'ready') return theirs('Android leaves this one to the user.');
  try {
    await care!.control(`${what}_${a.on ? 'on' : 'off'}`, '');
  } catch (e) {
    if (/find that switch/.test(reason(e))) return theirs('Ultron couldn’t find the switch on this phone.');
    if (what === 'battery_saver' && (await care!.overview().catch(() => null))?.charging) throw new Problem('Your phone is charging, and battery saver only starts when it isn’t.');
    throw new Problem(reason(e));
  }
  return { ok: true, say: `${SWITCH_NAME[what]} is ${a.on ? 'on' : 'off'}.` };
}

async function webSearch(a: Args): Promise<Result> {
  const query = text(a.query, 200);
  if (!query) throw new Problem('What should I look up?');
  await openUrl(`https://www.google.com/search?q=${encodeURIComponent(query)}`, 'I couldn’t open the browser.');
  return { ok: true, say: `Here is a search for ${query}.`, data: 'The search is open in the browser. You have not seen its results; phone_use_app with look reads them.' };
}

/** The app called *name* on this Android phone, by the name under its icon or the list in apps.ts. */
async function installedApp(name: string) {
  const all = ((await care?.apps(false).catch(() => null)) ?? []).filter((x) => x.opens);
  const known = findApp(name)?.android ?? [];
  // "YouTube" must not end up in YouTube Music.
  return all.find((x) => known.includes(x.id)) ?? (known.length ? all.find((x) => x.name.toLowerCase() === name.toLowerCase()) : matchApp(all, name)[0]);
}

/** YouTube has no command to play something by name, so this finds the video first, as a browser would. */
async function findVideo(what: string): Promise<Video | null> {
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), 12_000);
  try {
    const page = await fetch(videoSearch(what), { signal: stop.signal, headers: { 'Accept-Language': 'en' } });
    return page.ok ? firstVideo(await page.text()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}

async function play(a: Args): Promise<Result> {
  const what = text(a.what, 150);
  if (!what) throw new Problem('What should I play?');
  const named = text(a.app, 60);
  const youtube = findApp('youtube');
  if (named && findApp(named) !== youtube) {
    if (!android || !care) {
      const link = searchLink(named, what);
      if (!link) throw new Problem(`I can’t play something in ${named} on this phone. I can on YouTube.`);
      await openUrl(link, `I couldn’t open ${named}.`);
      return { ok: true, say: `Here is ${what} in ${named}. Tap it to play.`, data: 'NOT playing yet: the user has to tap it.' };
    }
    const app = await installedApp(named);
    if (!app) throw new Problem(`I can’t find ${named} on this phone. I can play it on YouTube instead.`);
    const how = await care.play('play', app.id, '', what);
    if (how !== 'missing') return heard(how === 'playing', what, app.name);
    return searchIn({ app: named, query: what });
  }
  const video = await findVideo(what);
  if (!video) {
    const r = await searchIn({ app: 'youtube', query: what });
    return { ...r, say: `I couldn’t pick a video by myself. Here are the results for ${what}: tap the one you want.`, data: 'NOT playing: YouTube shows the search results, and the user has to tap one.' };
  }
  const title = video.title ? `“${video.title}”` : what;
  const url = watch(video.id);
  if (!care) {
    await openUrl(url, 'I couldn’t open YouTube.');
    return { ok: true, say: `Here is ${title} on YouTube.` };
  }
  const app = await installedApp('youtube');
  let how = await care.play('view', app?.id ?? '', url, '');
  if (how === 'missing' && app) how = await care.play('view', '', url, '');
  if (how === 'missing') throw new Problem('I couldn’t open YouTube or a browser.');
  return heard(how === 'playing', title, 'YouTube');
}

const heard = (playing: boolean, what: string, where: string): Result =>
  playing
    ? { ok: true, say: `Playing ${what} on ${where}.` }
    : { ok: true, say: `I opened ${what} on ${where}, but I don’t hear it yet. If it doesn’t start, tap play there.`, data: 'It is open, but no sound has started so far. If you have phone_use_app, look what is in the way and start it.' };

async function media(a: Args): Promise<Result> {
  const c = care;
  if (!c) throw new Problem('I can’t control what plays on this phone.');
  const action = text(a.action);
  if (action === 'volume' || action === 'louder' || action === 'quieter') {
    const level = action === 'volume' ? whole(a.level, 0, 100, 'a volume') : Math.max(0, Math.min(100, (await c.volume(-1)) + (action === 'louder' ? 15 : -15)));
    const now = await c.volume(level);
    return { ok: true, say: now === 0 ? 'The sound is off.' : `The volume is at ${now} percent.` };
  }
  if (action !== 'play' && action !== 'pause' && action !== 'next' && action !== 'previous') throw new Problem('I don’t know that one.');
  const now = await c.mediaKey(action);
  if (now === 'nothing') return { ok: false, say: 'Nothing is playing.' };
  if (action === 'pause') return now === 'playing' ? { ok: false, say: 'It is still playing. That app may not listen to me.' } : { ok: true, say: 'Paused.' };
  if (now === 'silent') return { ok: false, say: 'I don’t hear anything playing.' };
  return { ok: true, say: action === 'play' ? 'Playing again.' : action === 'next' ? 'Here is the next one.' : 'Here is the one before.' };
}

async function searchIn(a: Args): Promise<Result> {
  const name = text(a.app, 60);
  const query = text(a.query, 200);
  if (!name || !query) throw new Problem('Search for what, and in which app?');
  const done = (where: string): Result => ({ ok: true, say: `Here is ${query} in ${where}.`, data: 'The search is open. You have not seen its results; phone_use_app with look reads them.' });
  if (android && care) {
    const app = await installedApp(name);
    const link = searchLink(name, query, app?.id);
    if (app && ((link && (await care.hand('view', app.id, link, ''))) || (await care.hand('search', app.id, '', query)))) return done(app.name);
    if (link && (await care.hand('view', '', link, ''))) return done(app ? app.name : 'your browser');
    if (!app) throw new Problem(`I can’t find ${name} on this phone.`);
    IntentLauncher.openApplication(app.id);
    return { ok: false, say: `${app.name} doesn’t let me search from outside, so I only opened it.`, data: `${ONLY_OPEN} phone_use_app can do it, if you have that tool.` };
  }
  const link = searchLink(name, query);
  if (!link) throw new Problem(`I can’t search in ${name} from here.`);
  await openUrl(link, `I couldn’t open ${name}.`);
  return done(name);
}

async function maps(a: Args): Promise<Result> {
  const place = text(a.place, 200);
  if (!place) throw new Problem('Which place?');
  const q = encodeURIComponent(place);
  const url = android ? (a.directions ? `google.navigation:q=${q}` : `geo:0,0?q=${q}`) : a.directions ? `maps://?daddr=${q}` : `maps://?q=${q}`;
  await openUrl(url, 'I couldn’t open the map.');
  return { ok: true, say: a.directions ? `Here are directions to ${place}.` : `Here is ${place}.` };
}

async function brightness(a: Args): Promise<Result> {
  const level = whole(a.level, 1, 100, 'a brightness');
  if (android) {
    // Android asks for this on its own settings page, so the answer comes later.
    if (!(await Brightness.getPermissionsAsync()).granted) {
      await leave(Brightness.requestPermissionsAsync());
      if (!(await Brightness.getPermissionsAsync()).granted) throw new Problem('Allow Ultron to change system settings on that page, then ask me again.');
    }
    await Brightness.setSystemBrightnessAsync(level / 100);
  } else await Brightness.setBrightnessAsync(level / 100);
  return { ok: true, say: `Brightness is at ${level} percent.` };
}

async function status(): Promise<Result> {
  const [power, net, screen] = await Promise.all([
    Battery.getPowerStateAsync().catch(() => null),
    Network.getNetworkStateAsync().catch(() => null),
    (android ? Brightness.getSystemBrightnessAsync() : Brightness.getBrightnessAsync()).catch(() => null),
  ]);
  const level = power && power.batteryLevel >= 0 ? Math.round(power.batteryLevel * 100) : null;
  const charging = power?.batteryState === Battery.BatteryState.CHARGING || power?.batteryState === Battery.BatteryState.FULL;
  return {
    ok: true,
    say: level === null ? 'This phone doesn’t tell me its battery level.' : `Your phone is at ${level} percent${charging ? ' and charging' : ''}.`,
    data: {
      battery_percent: level,
      charging,
      low_power_mode: power?.lowPowerMode,
      network: net?.type,
      online: net?.isInternetReachable ?? net?.isConnected,
      brightness_percent: screen === null ? null : Math.round(screen * 100),
      local_time: stamp(new Date()),
    },
  };
}

// -- calls, messages, place, clipboard -------------------------------------------------

async function call(a: Args, _: Ask, access: Access): Promise<Result> {
  const { value, who } = await reach(text(a.to, 120), 'phone', access);
  await openUrl(`tel:${encodeURIComponent(value.replace(/[^\d+*#]/g, ''))}`, 'This device can’t make calls.');
  return { ok: true, say: `${who} is ready to call. Press the call button.`, data: 'The dialler is open. The user has to press call.' };
}

async function message(a: Args, _: Ask, access: Access): Promise<Result> {
  const body = text(a.text, 2000);
  const { value, who } = await reach(text(a.to, 120), a.via === 'email' ? 'email' : 'phone', access);
  const ready: Result = { ok: true, say: `The message to ${who} is ready. Check it and press send.`, data: 'The message is open but NOT sent. The user has to press send.' };
  if (a.via === 'email') {
    const subject = encodeURIComponent(text(a.subject, 200));
    await openUrl(`mailto:${encodeURIComponent(value)}?subject=${subject}&body=${encodeURIComponent(body)}`, 'I couldn’t find an email app.');
    return ready;
  }
  if (a.via === 'whatsapp') {
    // WhatsApp needs the country code. Without one it opens with the text, and the person picks the chat.
    const digits = value.replace(/^00/, '+').replace(/[^\d+]/g, '');
    const to = digits.startsWith('+') ? `phone=${digits.slice(1)}&` : '';
    await openUrl(`whatsapp://send?${to}text=${encodeURIComponent(body)}`, 'I couldn’t open WhatsApp. Is it installed?');
    return to ? ready : { ...ready, say: `Your message is in WhatsApp. ${who}’s number has no country code, so pick the chat yourself.` };
  }
  if (a.via !== 'sms') throw new Problem('I can prepare a text message, a WhatsApp message or an email.');
  if (!(await SMS.isAvailableAsync())) throw new Problem('This device can’t send text messages.');
  await leave(SMS.sendSMSAsync([value], body));
  return ready;
}

async function where(): Promise<Result> {
  await permit(Location.requestForegroundPermissionsAsync, 'your location');
  const at = (await Location.getLastKnownPositionAsync({ maxAge: 120_000, requiredAccuracy: 200 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
  const { latitude, longitude, accuracy } = at.coords;
  const [p] = await Location.reverseGeocodeAsync({ latitude, longitude }).catch(() => []);
  const address = p ? [p.name, p.street, p.district, p.city, p.region, p.country].filter((x, i, all) => x && all.indexOf(x) === i).join(', ') : '';
  return { ok: true, say: address ? `You are near ${address}.` : 'I have your position, but no address for it.', data: { address, latitude, longitude, accuracy_m: accuracy && Math.round(accuracy) } };
}

async function clipboard(a: Args, ask: Ask): Promise<Result> {
  if (a.action === 'write') {
    const words = text(a.text, 5000);
    if (!words) throw new Problem('What should I copy?');
    await Clipboard.setStringAsync(words);
    return { ok: true, say: 'Copied.' };
  }
  const copied = (await Clipboard.getStringAsync()).slice(0, 4000);
  if (!copied.trim()) return { ok: true, say: 'Nothing is copied.', data: '' };
  // It may well be a password, so it is shown before it goes anywhere.
  if (!(await ask({ title: 'Let Ultron read what you copied?', lines: [copied.length > 160 ? `${copied.slice(0, 160)}…` : copied], yes: 'Let it read' }))) return declined('your clipboard');
  return { ok: true, say: 'I’ve read it.', data: copied };
}

// -- phone care ------------------------------------------------------------------------

function needCare() {
  if (!care) throw new Problem(android ? 'That needs the full Ultron app; Expo Go can’t do it.' : 'iPhones don’t let apps look into that.');
  return care;
}
const needsUsage = 'To see how big your apps are, open Phone care and allow usage access.';
const row = (a: { name: string; size: number | null; system: boolean; lastUsed: number | null }) => ({
  name: a.name, size: a.size === null ? undefined : size(a.size), came_with_phone: a.system, last_used: a.lastUsed ? ago(a.lastUsed) : undefined,
});

async function storage(): Promise<Result> {
  const c = needCare();
  const [o, access] = await Promise.all([c.overview(), c.access()]);
  const apps = access.usage ? sortApps(await c.apps(true), 'size').slice(0, 15) : [];
  const biggest = apps.slice(0, 3).map((a) => `${a.name}, ${size(a.size ?? 0)}`).join('; ');
  return {
    ok: true,
    say: `${advice(o)} ${biggest ? `Your biggest apps are ${biggest}.` : needsUsage}`,
    data: {
      storage_total: size(o.storageTotal), storage_free: size(o.storageFree), apps_use: o.appsSize ? size(o.appsSize) : undefined, app_caches: o.cacheSize ? size(o.cacheSize) : undefined,
      memory_total: size(o.ramTotal), memory_free: size(o.ramFree), battery_celsius: o.batteryTemperature, battery_health: o.batteryHealth,
      model: o.model, android: o.android, security_patch: o.securityPatch, biggest_apps: apps.map(row), note: apps.length ? undefined : needsUsage,
    },
  };
}

async function speed(a: Args): Promise<Result> {
  const c = needCare();
  const part: Part = a.part === 'memory' || a.part === 'battery' ? a.part : 'processor';
  const before = await c.overview();
  const reasons = part === 'battery' ? [] : slowing(before, part);
  const phone = { memory_free: size(before.ramFree), memory_total: size(before.ramTotal), storage_free: size(before.storageFree), battery_celsius: before.batteryTemperature, battery_saver: before.saver, slows_it_down: reasons };
  if (Number(Platform.Version) < 28 || (await c.controlState()) !== 'ready') {
    const fine = part === 'battery' ? '' : 'Storage and memory are fine, so an app may be the reason. ';
    return { ok: true, say: `${reasons.join(' ') || fine}${reasons.length ? ' ' : ''}Android doesn’t tell me which app it is, but its own battery page shows it. The page that opens leads there.`, data: { ...phone, note: 'Android does not tell what each app uses. The Speed page in Ultron is open; phone_use_app can read the battery page in Settings.' }, show: 'speed' };
  }
  const use = await c.using(part).catch((e) => {
    throw new Problem(reason(e));
  });
  const now = await c.overview();
  return {
    ok: true,
    say: [...reasons, verdict(part, use, now)].join(' '),
    data: { ...phone, processor_busy: use.busy === null ? undefined : `${Math.round(use.busy)}%`, apps: use.apps.slice(0, 12).map((u) => ({ name: u.name, uses: used(part, u), limited: u.limited || undefined })) },
  };
}

async function clean(a: Args): Promise<Result> {
  if (a.what === 'built_in_apps') {
    needCare();
    return { ok: true, say: 'Here are the apps that came with your phone. Tap one to see what it is and whether it can go.', data: 'The list is open. NOTHING was removed: the user decides there.', show: 'built_in' };
  }
  const { files } = await needCare().access();
  return {
    ok: true,
    say: files ? 'Phone care is open. Scan, then tick what should go.' : 'Phone care is open. Allow file access there first, then scan.',
    data: 'The Phone care screen is open. NOTHING was deleted: the user scans and picks there.',
    show: 'care',
  };
}

/** What the owner is asked first. Undoing something needs no question. */
const CONTROL: Record<Exclude<AppAction, 'remove' | 'restore'>, ((name: string) => Question) | null> = {
  stop: (n) => ({ title: `Stop ${n}?`, lines: ['It closes now, and anything unsaved in it is lost.', 'It can’t notify you until you open it again.'], yes: 'Stop it' }),
  freeze: (n) => ({ title: `Freeze ${n}?`, lines: ['It can’t run or notify you, and its icon disappears.', `Its data stays. Say “unfreeze ${n}” to get it back.`], yes: 'Freeze it' }),
  unfreeze: null,
  limit: (n) => ({ title: `Limit ${n}?`, lines: ['It only runs while you use it. Its messages may come late.'], yes: 'Limit it' }),
  unlimit: null,
};

/** The one app the owner means. */
async function theApp(name: string) {
  if (!name) throw new Problem('Which app?');
  const hits = matchApp(await needCare().apps(false), name);
  if (!hits.length) throw new Problem(`I couldn’t find ${name} on this phone.`);
  if (hits.length > 1) throw new Problem(`Which one: ${hits.slice(0, 5).map((x) => x.name).join(', ')}?`);
  return hits[0];
}

async function appAccess(a: Args, ask: Ask): Promise<Result> {
  const c = needCare();
  const told = (e: unknown) => {
    throw new Problem(reason(e));
  };
  if (a.action === 'who_can_use' || a.action === 'take_away') {
    const group = text(a.permission) as Permission;
    if (!Object.hasOwn(PERMISSION, group)) throw new Problem('Which permission do you mean?');
    const [, thing] = PERMISSION[group];
    if (a.action === 'who_can_use') {
      const names = await c.holders(group);
      const some = names.slice(0, 8).join(', ');
      return { ok: true, say: names.length ? `These apps may use ${thing}: ${some}${names.length > 8 ? `, and ${names.length - 8} more` : ''}.` : `No app may use ${thing}.`, data: names };
    }
    const app = await theApp(text(a.name, 80));
    const permit = (await c.permissions(app.id).catch(told))!.find((p) => p.group === group);
    if (!permit?.has.length) return { ok: true, say: `${app.name} can’t use ${thing}.`, data: 'It was already so. Nothing was changed.' };
    if ((await c.controlState()) !== 'ready') {
      await c.openAppInfo(app.id);
      return { ok: false, say: `Android leaves that to you: tap Permissions on this page.`, data: 'Nothing was changed yet. Android’s page for the app is open.' };
    }
    if (!(await ask({ title: `Take ${thing} away from ${app.name}?`, lines: ['The app closes if it is open. It may ask you for this again.'], yes: 'Take away' }))) return declined(app.name);
    await c.permit(app.id, permit.has, false).catch(told);
    return { ok: true, say: `${app.name} can’t use ${thing} any more.` };
  }
  if (a.action !== 'block_internet' && a.action !== 'allow_internet') throw new Problem('I don’t know how to do that with apps.');
  const app = await theApp(text(a.name, 80));
  const block = a.action === 'block_internet';
  const now = await c.blocks();
  const blocked = now.apps.includes(app.id);
  if (!block && !blocked) return { ok: true, say: `I’m not blocking the internet for ${app.name}.` };
  if (block && blocked && now.on) return { ok: true, say: `${app.name} is already off the internet.` };
  const lines = ['It can’t go online, on Wi-Fi or mobile data, until you allow it again.', ...beforeBlock(now)];
  if (block && !(await ask({ title: `Block the internet for ${app.name}?`, lines, yes: 'Block it' }))) return declined(app.name);
  await setOnline(app.id, block).catch(told);
  return { ok: true, say: block ? `${app.name} is off the internet. Say “allow internet for ${app.name}” to undo it.` : `${app.name} may use the internet again.` };
}

async function apps(a: Args, ask: Ask): Promise<Result> {
  const c = needCare();
  if (a.action !== 'list') {
    const name = text(a.name, 80);
    const app = await theApp(name);
    const act = text(a.action) as keyof typeof CONTROL;
    if (Object.hasOwn(CONTROL, act)) {
      if ((await c.controlState()) !== 'ready') {
        if (act !== 'stop') {
          await c.openAppInfo(app.id);
          return { ok: false, say: `Android doesn’t let an app ${act} another one. This is ${app.name}’s page: see what you can change there.`, data: 'Nothing was changed. Android’s page for the app is open.' };
        }
        if (!(await reachOn())) return NEEDS_REACH;
      }
      if (act === 'freeze' && app.frozen) return { ok: true, say: `${app.name} is already frozen.` };
      if (act === 'unfreeze' && !app.frozen) return { ok: true, say: `${app.name} isn’t frozen.` };
      if (act === 'stop' && !app.stoppable) throw new Problem(`Your phone needs ${app.name} right now, so I leave it alone.`);
      if ((act === 'freeze' || act === 'limit') && !app.freezable) throw new Problem(`${app.name} ${app.system ? 'came with your phone' : 'is needed by your phone right now'}, so I leave it alone.`);
      const question = CONTROL[act]?.(app.name);
      if (question && !(await ask(question))) return declined(app.name);
      await c.control(act, app.id).catch((e) => {
        throw new Problem(reason(e));
      });
      return { ok: true, say: did(act, app.name) };
    }
    if (act as string !== 'uninstall') throw new Problem('I don’t know how to do that with apps.');
    if (app.system) {
      return { ok: false, say: `${app.name} came with your phone. If it can go, you’ll find it in this list.`, data: 'Nothing was changed. The list of built-in apps is open.', show: 'built_in' };
    }
    await c.uninstall(app.id);
    return { ok: true, say: `Android is asking you to confirm removing ${app.name}.`, data: 'NOT removed yet: the user has to confirm in Android’s own question.' };
  }
  const by: Sort = a.sort === 'unused' || a.sort === 'name' ? a.sort : 'size';
  const { usage } = await c.access();
  if (!usage && by !== 'name') throw new Problem('To see app sizes and when you last used them, open Phone care and allow usage access.');
  const some = sortApps(await c.apps(usage), by).slice(0, by === 'name' ? 200 : 20);
  if (by === 'unused') {
    const top = some.slice(0, 5).map((x) => x.name).join(', ');
    return {
      ok: true,
      say: some.length ? `You haven’t used these for a month or more: ${top}${some.length > 5 ? `, and ${some.length - 5} more` : ''}.` : 'You have used every app you installed in the last month.',
      data: some.map((x) => ({ ...row(x), unused_days: Math.floor(unusedFor(x) / DAY) })),
    };
  }
  return { ok: true, say: `${by === 'size' ? 'Your biggest apps are' : 'Your apps:'} ${some.slice(0, 5).map((x) => (x.size === null || by === 'name' ? x.name : `${x.name}, ${size(x.size)}`)).join('; ')}.`, data: some.map(row) };
}

async function clearCaches(_: Args, ask: Ask): Promise<Result> {
  const c = needCare();
  if ((await c.controlState()) !== 'ready') {
    if (!(await reachOn())) return NEEDS_REACH;
    if (!(await c.access()).usage) {
      await c.openAccess('usage');
      return { ok: false, say: 'First let me see which apps have a cache: switch Ultron on here, then ask me again.', data: 'Nothing was cleared. Android’s page for usage access is open.' };
    }
    const some = withCache(await c.apps(true));
    if (!some.length) return { ok: true, say: 'Your apps’ caches are almost empty already.' };
    if (!(await ask(aboutCaches(some)))) return declined('the caches');
    const { done, freed } = await c.clearCachesOf(some.map((x) => x.id)).catch((e) => {
      throw new Problem(reason(e));
    });
    if (!done) throw new Problem('I couldn’t find the “Clear cache” button on this phone.');
    return { ok: true, say: cleared(freed, done), data: { apps_done: done, of: some.length, freed: size(freed) } };
  }
  if (!(await ask({ title: 'Clear the cache of every app?', lines: ['Apps make these temporary files again when they need them.', 'Accounts, chats, photos and settings stay.'], yes: 'Clear' }))) return declined('the caches');
  const { freed } = await c.control('clear_caches', '').catch((e) => {
    throw new Problem(reason(e));
  });
  return { ok: true, say: cleared(freed), data: { freed: size(freed) } };
}

/** Work inside another app. *screen* belongs to this one request, see screen.ts. */
async function useApp(a: Args, _ask: Ask, _access: Access, screen?: Screen): Promise<Result> {
  const c = needCare();
  if (!screen || !canUseApps) throw new Problem('I can’t use other apps on this phone.');
  const action = text(a.action) as Action;
  if (!ACTIONS.includes(action)) throw new Problem('I don’t know that step.');
  if (!(await reachOn())) return NEEDS_REACH;
  let what = typeof a.text === 'string' ? a.text.slice(0, 4000) : '';
  if (action === 'open') {
    const name = text(a.name, 60);
    if (!name) throw new Problem('Which app?');
    const all = (await c.apps(false)).filter((x) => x.opens);
    const known = findApp(name)?.android ?? [];
    const app = matchApp(all, name)[0] ?? all.find((x) => known.includes(x.id));
    if (!app) throw new Problem(`I can’t find ${name} on this phone.`);
    what = app.id;
  } else if ((action === 'type' || action === 'replace') && !what.trim()) throw new Problem('What should I type?');
  const number = Math.round(Number(a.number ?? -1));
  return screen.use(action, Number.isFinite(number) ? number : -1, what).catch((e) => {
    throw new Problem(reason(e));
  });
}

async function press(a: Args): Promise<Result> {
  const button = text(a.button) as PhoneButton;
  if (!BUTTONS.includes(button)) throw new Problem('Which button?');
  if (!canUseApps) throw new Problem('I can’t press that on this phone.');
  if (!(await reachOn())) return NEEDS_REACH;
  await needCare().press(button).catch((e) => {
    throw new Problem(reason(e));
  });
  return { ok: true, say: button === 'screenshot' ? 'I took a screenshot.' : 'Done.' };
}

const TOOLS: Record<string, (a: Args, ask: Ask, access: Access, screen?: Screen) => Promise<Result>> = {
  phone_contacts: contacts,
  phone_calendar: calendar,
  phone_reminders: reminders,
  phone_alarm: alarm,
  phone_timer: timer,
  phone_open_app: openApp,
  phone_open_settings: openSettings,
  phone_switch: flipSwitch,
  phone_web_search: webSearch,
  phone_play: play,
  phone_media: media,
  phone_search_in_app: searchIn,
  phone_maps: maps,
  phone_brightness: brightness,
  phone_status: status,
  phone_call: call,
  phone_message: message,
  phone_location: where,
  phone_clipboard: clipboard,
  phone_storage: storage,
  phone_speed: speed,
  phone_clean: clean,
  phone_apps: apps,
  phone_app_access: appAccess,
  phone_clear_caches: clearCaches,
  phone_use_app: useApp,
  phone_press: press,
};

export async function runTool(name: string, args: Args, access: Access, ask: Ask, screen?: Screen): Promise<Result> {
  if (!allowed(name, access)) return { ok: false, say: 'That is switched off in my settings.' };
  try {
    return await TOOLS[name](args && typeof args === 'object' ? args : {}, ask, access, screen);
  } catch (e) {
    if (e instanceof Problem) return { ok: false, say: e.message };
    console.warn(`${name} failed`, e);
    return { ok: false, say: 'Your phone refused that.', data: e instanceof Error ? e.message.slice(0, 300) : undefined };
  }
}
