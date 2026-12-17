/** The native Phone care module (modules/phone-care). Android only, and not in Expo Go. */
import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import { AppState, Linking, PermissionsAndroid, Platform } from 'react-native';

export type Kind = 'junk' | 'leftover' | 'duplicate' | 'apk' | 'download' | 'large';
export type Found = {
  id: number; name: string; folder: string; uri: string; size: number; modified: number; kinds: Kind[];
  /** Copies of each other share a number; 0 means there are none. */
  group: number;
  keep: boolean;
};
export type Scan = {
  files: number; unreadable: number; types: Record<string, number>; totals: Record<Kind, { count: number; bytes: number }>; found: Found[];
};
export type Trashed = { id: string; name: string; folder: string; size: number; at: number };
export type Done = {
  at: number; what: 'moved' | 'restored' | 'deleted' | 'uninstall' | 'used' | 'pressed' | 'clear_caches' | 'block' | 'unblock' | 'grant' | 'revoke' | AppAction; bytes: number; names: string;
  /** The app that was changed, or ''. */
  app: string;
  permissions: string[]; group: Permission | null;
};
export type App = {
  id: string; name: string; system: boolean; opens: boolean; frozen: boolean;
  /** False for what the phone needs: the home screen, keyboard, calls, messages, Ultron itself… */
  stoppable: boolean;
  /** Also false for apps that came with the phone, unless the list of built-in apps clears them. */
  freezable: boolean;
  size: number | null; cache: number | null; lastUsed: number | null; installedAt: number | null;
};
export type AppAction = 'stop' | 'freeze' | 'unfreeze' | 'limit' | 'unlimit' | 'remove' | 'restore';
export type BuiltIn = {
  id: string; name: string; state: 'on' | 'frozen' | 'removed';
  /** The list says it can go. Otherwise: think first. */
  safe: boolean;
  about: string; removable: boolean;
  /** Why it has to stay for now, or null. */
  why: string | null;
};
export type Permission =
  | 'location' | 'camera' | 'microphone' | 'contacts' | 'sms' | 'call_log' | 'phone' | 'files' | 'calendar' | 'nearby' | 'activity' | 'body' | 'notifications';
/** *has*: what the app may use now. *give*: what switching it on gives. */
export type Permit = { group: Permission; has: string[]; give: string[] };
/** *on*: the block is in place. *otherVpn*: a VPN that isn't Ultron's is on. *asks*: Android will ask the owner first. */
export type Blocks = { apps: string[]; on: boolean; otherVpn: boolean; asks: boolean };
export type Switch = 'wifi' | 'bluetooth' | 'mobile_data' | 'location' | 'airplane_mode' | 'battery_saver' | 'dark_mode' | 'flashlight';
/** Ultron's switch on Android's Accessibility page. *starting*: it is on, but Android hasn't started it. */
export type ReachState = 'on' | 'off' | 'starting';
export type PhoneButton = 'home' | 'back' | 'recent_apps' | 'notifications' | 'quick_settings' | 'lock' | 'screenshot' | 'scroll_down' | 'scroll_up';
/** *waiting*: Ultron, a call or another app uses the microphone. *muted*: Android gives it silence. */
export type Wake = { on: boolean; screenOff: boolean; state: 'off' | 'starting' | 'listening' | 'waiting' | 'muted' | 'microphone' | 'broken' };
/** Where Shizuku stands: the app that gives Ultron extra access, on the phone itself. */
export type ControlState = 'missing' | 'stopped' | 'old' | 'ask' | 'refused' | 'ready';
export type Overview = {
  storageTotal: number; storageFree: number; appsSize?: number | null; cacheSize?: number | null;
  ramTotal: number; ramFree: number; ramLow: boolean;
  /** Battery saver is on, which also slows a phone down. */
  saver: boolean;
  charging: boolean;
  batteryTemperature: number | null; batteryHealth: string | null; batteryCycles: number | null; hot: boolean | null;
  model: string; android: string; securityPatch: string; cores: number; upHours: number;
};
export type Part = 'processor' | 'memory' | 'battery';
export type Use = {
  /** '' is Android itself, or apps that are gone. */
  id: string; name: string;
  /** Percent of the whole processor, bytes of memory, or percent of the battery that was used. */
  value: number;
  /** Bytes that Android takes back as soon as it needs them. */
  ready: number;
  /** For how many ms it kept the phone awake with the screen off. */
  awake: number;
  limited: boolean; stoppable: boolean; limitable: boolean;
};
/** *busy*: percent of the processor. *on*: ms on battery since the last full charge. The apps that use the most come first. */
export type Using = { busy: number | null; on: number | null; apps: Use[] };
export type CareAccess = { usage: boolean; files: boolean };
export type Said = 'said' | 'stopped' | 'muted' | 'none' | 'failed';
export type Moved = { moved: string[]; bytes: number; failed: { id: number; name: string; why: string }[] };

type Native = {
  access(): Promise<CareAccess>;
  openAccess(what: 'usage' | 'files'): Promise<void>;
  overview(): Promise<Overview>;
  /** Sizes and last use take longer, and need usage access. */
  apps(sizes: boolean): Promise<App[]>;
  scan(): Promise<Scan>;
  cancelScan(): Promise<void>;
  discard(ids: number[]): Promise<Moved>;
  trash(): Promise<Trashed[]>;
  restore(ids: string[]): Promise<number>;
  deleteForever(ids: string[]): Promise<number>;
  /** The last 200 things done here, newest first. */
  history(): Promise<Done[]>;
  uninstall(id: string): Promise<void>;
  openAppInfo(id: string): Promise<void>;
  /** Android's own way, after its own question: only caches in shared storage. */
  clearCaches(): Promise<boolean>;
  controlState(): Promise<ControlState>;
  askControl(): Promise<boolean>;
  openShizuku(): Promise<void>;
  limited(): Promise<string[]>;
  /** One action from the fixed list, checked afterwards. Fails with a sentence for the owner. */
  control(action: AppAction | 'clear_caches' | `${Switch}_${'on' | 'off'}`, app: string): Promise<{ freed: number }>;
  /** Needs Shizuku and Android 9, and takes a few seconds. */
  using(part: Part): Promise<Using>;
  /** *known* is false until the list of built-in apps was fetched. */
  builtIn(): Promise<{ known: boolean; apps: BuiltIn[] }>;
  fetchBuiltIn(): Promise<void>;
  permissions(id: string): Promise<Permit[]>;
  /** The names of the apps that may use it. */
  holders(group: Permission): Promise<string[]>;
  permit(id: string, names: string[], allow: boolean): Promise<void>;
  blocks(): Promise<Blocks>;
  /** With no app: switch blocking on again. Android asks the owner the first time. */
  block(id: string, on: boolean): Promise<void>;
  /**
   * Hand something to an app. *id* '' lets Android pick one. False when the app can't take it.
   */
  hand(action: 'view' | 'search' | 'play', id: string, url: string, query: string): Promise<boolean>;
  /** The same, after pausing what plays now; then wait for sound. *missing*: the app can't take it. */
  play(action: 'view' | 'play', id: string, url: string, query: string): Promise<'playing' | 'silent' | 'missing'>;
  /** What is so afterwards. *nothing*: there was nothing to pause. */
  mediaKey(key: 'play' | 'pause' | 'next' | 'previous'): Promise<'playing' | 'silent' | 'nothing'>;
  /** Set the media volume, or only read it with -1. In percent. */
  volume(percent: number): Promise<number>;
  /** Say it, and wait until it was said. *muted*: the media volume is at zero. *none*: the phone has no speech engine. */
  say(text: string, hindi: boolean): Promise<Said>;
  hush(): Promise<void>;
  /** "Hey Ultron", see Wake.kt. It needs Reach, the microphone and Android 10. */
  wake(): Promise<Wake>;
  setWake(on: boolean, screenOff: boolean): Promise<void>;
  locked(): Promise<boolean>;
  /** Waits until the owner unlocks the phone; false when they don't. */
  unlocked(seconds: number): Promise<boolean>;
  reach(): Promise<ReachState>;
  openReach(): Promise<void>;
  /** What Ultron's button and its card show over other apps, as JSON. */
  show(what: string): Promise<void>;
  bubbleShown(): Promise<boolean>;
  showBubble(on: boolean): Promise<void>;
  /** Start or stop getting onBubble. Gives what the owner did there while Ultron was closed. */
  hearBubble(on: boolean): Promise<{ what: string; text: string } | null>;
  /** An Android settings page, or an alarm or timer for the clock app. Fails when the phone lacks it. */
  openPage(action: string, extras: Record<string, string | number | boolean>): Promise<void>;
  /** Android asks the owner something for Ultron: the button's card makes room. */
  asking(on: boolean): Promise<void>;
  /** Is it so already, such as "wifi_on"? Null when that can't be told. */
  isDone(action: string): Promise<boolean | null>;
  /** Puts Ultron's own app behind the one the owner was in. */
  behind(): Promise<boolean>;
  /** The name of the app in front, or ''. */
  front(): Promise<string>;
  press(button: PhoneButton): Promise<void>;
  /** Using other apps for the owner, see screen.ts. *screenStep* gives JSON. *screenEnd* also stops clearCachesOf. */
  screenStart(): Promise<void>;
  screenStep(action: string, number: number, text: string, agreed: boolean): Promise<string>;
  screenEnd(): Promise<void>;
  /** On Android's own page for each app. *done*: how many. */
  clearCachesOf(ids: string[]): Promise<{ done: number; freed: number }>;
  /** Keeps timers running behind another app, see useUltron.ts. */
  busy(): Promise<void>;
  addListener(event: 'onScan', listener: (e: { files: number; stage: 'looking' | 'comparing' }) => void): EventSubscription;
  /** Ultron's switch was flipped. */
  addListener(event: 'onReach', listener: () => void): EventSubscription;
  /** The owner used Ultron's button over another app: tap, text, yes, always, no or close. Or said "Hey Ultron": wake. */
  addListener(event: 'onBubble', listener: (e: { what: string; text: string }) => void): EventSubscription;
  /** Which app clearCachesOf is at. */
  addListener(event: 'onHands', listener: (e: { name: string; at: number; of: number }) => void): EventSubscription;
};

/** Null on an iPhone, in the browser and in Expo Go. */
export const care = requireOptionalNativeModule<Native>('PhoneCare');

/** Working in other apps needs Android 9 or newer, and the owner's switch. */
export const canUseApps = care !== null && Number(Platform.Version) >= 28;

export const reachOn = async () => canUseApps && (await care!.reach().catch(() => 'off')) === 'on';

/** Switch "Hey Ultron" on or off. False when the owner doesn't allow the microphone. */
export async function setWake(on: boolean, screenOff: boolean): Promise<boolean> {
  if (on && (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) !== 'granted') return false;
  // Its notification shows that it listens, and turns it off. It also works without.
  if (on && Number(Platform.Version) >= 33) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
  await care?.setWake(on, screenOff);
  return true;
}
export const canWake = canUseApps && Number(Platform.Version) >= 29;

let questions = 0;
/** Android shows its question on top of Ultron's own app. Afterwards, the owner goes back to the app they were in. */
export async function asking<T>(ask: () => Promise<T>): Promise<T> {
  const here = AppState.currentState === 'active';
  if (here) return ask();
  const mine = ++questions;
  await care?.asking(true).catch(() => undefined);
  try {
    return await ask();
  } finally {
    // An older question, left open, ends when a new one comes. The new one is still on the screen then.
    if (mine === questions) {
      await care?.asking(false).catch(() => undefined);
      await care?.behind().catch(() => false);
    }
  }
}

/** Ask to see the files: a prompt on Android 10 and older, a settings page after that. */
export async function askForFiles(): Promise<void> {
  if (Number(Platform.Version) >= 30) return care?.openAccess('files');
  const got = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE,
    PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
  ]);
  if (Object.values(got).includes('never_ask_again')) await care?.openAccess('files');
}

/** Block or allow an app's internet. Then ask for notifications, the only way to hear that a block ended by itself. */
export async function block(id: string, on: boolean): Promise<void> {
  await care?.block(id, on);
  if (on && Number(Platform.Version) >= 33) PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
}

/** Shizuku's page in the Play Store, or on its own site when there is no store. */
export const getShizuku = () =>
  Linking.openURL('market://details?id=moe.shizuku.privileged.api').catch(() => Linking.openURL('https://shizuku.rikka.app/download/'));
