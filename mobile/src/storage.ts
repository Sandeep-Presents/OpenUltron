import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { NO_AI, type Ai } from './brain';
import type { Access } from './phone/commands';
import type { Language, ReplyStyle } from './text';

export type Settings = {
  /** Say the answers aloud. */
  speak: boolean;
  language: Language;
  style: ReplyStyle;
  callMe: string;
  /** Listen again after each spoken reply. */
  handsFree: boolean;
  /** What on this phone Ultron may use. The system asks for its own permission too, on first use. */
  access: Access;
  /** Apps that Ultron may work in without asking each time, by their ids. */
  apps: string[];
};

export const DEFAULTS: Settings = {
  speak: true,
  language: 'en',
  style: 'short',
  callMe: 'sir',
  handsFree: true,
  access: { apps: true, alarms: true, contacts: true, calendar: true, messages: true, location: true, clipboard: true, care: true, screen: true },
  apps: [],
};

// The browser preview (development only) has no secure store.
const web = Platform.OS === 'web';

async function read<T>(key: string): Promise<T | null> {
  try {
    const raw = web ? localStorage.getItem(key) : await SecureStore.getItemAsync(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null; // unreadable (e.g. restored to a new phone): start fresh
  }
}

async function write(key: string, value: unknown): Promise<void> {
  const raw = JSON.stringify(value);
  if (web) localStorage.setItem(key, raw);
  else await SecureStore.setItemAsync(key, raw, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

/** The AI service and the owner's key for it, kept in the Keychain / Keystore. */
export const loadAi = async (): Promise<Ai> => ({ ...NO_AI, ...(await read<Ai>('ultron.ai')) });
export const saveAi = (ai: Ai) => write('ultron.ai', ai);

export const loadSettings = async (): Promise<Settings> => {
  const saved = await read<Partial<Settings>>('ultron.settings');
  // Before *apps* was there, working in other apps needed another app, and was off for nearly everyone.
  const access = { ...DEFAULTS.access, ...saved?.access, ...(saved && !saved.apps ? { screen: true } : {}) };
  return { ...DEFAULTS, ...saved, access };
};
export const saveSettings = (s: Settings) => write('ultron.settings', s);
