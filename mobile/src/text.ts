/** Words in and out: the persona prompt, speech clean-up, sentences. */

export type Language = 'en' | 'hi';
export type ReplyStyle = 'short' | 'detailed';

/** *clock* is the phone's local time when Ultron may use the phone, or empty when it may not. *apps*: it may work inside other apps. *at*: the app in front. */
export function systemPrompt(o: { style: ReplyStyle; language: Language; callMe: string }, clock = '', apps = false, at = ''): string {
  const length =
    o.style === 'short'
      ? 'Reply in one to three short spoken sentences.'
      : 'Reply thoroughly but conversationally, in short spoken sentences.';
  const language =
    o.language === 'hi'
      ? 'Reply in simple spoken Hindi written in Devanagari script (keep English tech words in Latin letters).'
      : 'Always reply in English, even if the user mixes in Hindi words.';
  return (
    'Your name is Ultron: a calm, confident, precise and highly capable personal AI assistant. You are speaking out loud. ' +
    'Never call yourself Nemotron, Qwen, Gemma or any model name, and never mention NVIDIA, Google or who trained you. ' +
    'If asked who you are or who made you, say exactly: I am Ultron, an Artificial Intelligence created by your creator. ' +
    (clock
      ? `You run on the user's phone, where it is now ${clock}. Your tools act on this phone, and it asks the user itself before anything is ` +
        'changed or deleted, so call a tool right away instead of asking first, and report honestly what the result says. ' +
        'Do everything the user asked for, not just the first part: opening an app is not playing or searching something in it. ' +
        'Look an id up with search or list; never invent one. You cannot reach a computer' + (apps
          ? ". You can do whole tasks inside the user's apps with phone_use_app, also ones that go through several apps. Plan the steps first, take the direct tools where one does the job, " +
            'since they are faster, and do the rest in the app. Keep going until everything the user asked for is done or only the user can decide; never stop after opening an app, and never tell the user to do a step you can do. ' +
            'Saying that you open or do something does nothing: only a tool call does. A name that is no app, such as a person, a chat or a tab, is something on the screen. ' +
            (at ? `The user is looking at the app ${at.slice(0, 60)} right now, and "this" or "here" means what is on its screen: look at it first. ` : '')
          : ", and cannot see or press anything inside other apps: the user can allow that in your Settings, under 'Work in my apps'. ")
      : "You run on the user's phone, but may not use anything on it: the user switched that off in Settings. ") +
    'Speech-to-text can mishear; if a request looks garbled, briefly ask the user to repeat it. ' +
    `${language} ${length} Never use markdown, lists, code blocks or emoji.` +
    (o.callMe ? ` Address the user as "${o.callMe}" occasionally.` : '')
  );
}

/** Same clean-up as the desktop HUD: no model names, no markdown. */
export function cleanForSpeech(text: string): string {
  const by = 'created by my creator';
  return text
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    .replace(/\b(a |an )?(large )?language model (called |named )?Nemotron\b/gi, 'Ultron')
    .replace(/\bNemotron\b/gi, 'Ultron')
    .replace(/\b(a |an )?(large )?language model\b/gi, 'an Artificial Intelligence')
    .replace(/\b(trained|created|made|developed|built) by (the )?(researchers |team )?(from |at )?NVIDIA( researchers| team)?/gi, by)
    .replace(/\b(created |made |built )?by (your|my|the user's) creator\b/gi, by)
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/[*#`>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Finished sentences at the front of *text*, and what is still being written. */
export function takeSentences(text: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let m: RegExpMatchArray | null;
  while ((m = text.match(/^([\s\S]*?[.!?…।])\s+/))) {
    sentences.push(m[1]);
    text = text.slice(m[0].length);
  }
  return { sentences, rest: text };
}

/** True when there is something to say aloud (any script, not just Latin). */
export const speakable = (text: string) => /[\p{L}\p{N}]/u.test(text);

const TOOL_LABELS: Record<string, string> = {
  phone_web_search: 'Opening a web search',
  phone_contacts: 'Looking at your contacts',
  phone_calendar: 'Looking at your calendar',
  phone_alarm: 'Setting an alarm',
  phone_timer: 'Starting a timer',
  phone_reminders: 'Checking phone reminders',
  phone_open_app: 'Opening an app on your phone',
  phone_play: 'Finding it to play',
  phone_media: 'Changing what plays',
  phone_search_in_app: 'Searching in an app',
  phone_open_settings: 'Opening phone settings',
  phone_maps: 'Opening the map',
  phone_brightness: 'Changing the brightness',
  phone_status: 'Checking your phone',
  phone_call: 'Preparing a call',
  phone_message: 'Preparing a message',
  phone_location: 'Finding where you are',
  phone_clipboard: 'Using the clipboard',
  phone_storage: 'Checking your phone’s storage',
  phone_clean: 'Opening Phone care',
  phone_speed: 'Looking at what your phone is doing',
  phone_apps: 'Looking at your apps',
  phone_app_access: 'Looking at what apps may use',
  phone_clear_caches: 'Clearing app caches',
  phone_switch: 'Flipping a switch',
  phone_use_app: 'Working in your apps',
  phone_press: 'Pressing a button',
};

export function toolLabel(name: string): string {
  if (TOOL_LABELS[name]) return TOOL_LABELS[name];
  const words = name.replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Using a tool';
}
