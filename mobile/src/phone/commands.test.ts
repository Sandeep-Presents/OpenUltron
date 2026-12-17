import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findApp } from './apps.ts';
import { TOOLS, toolsFor } from './tools.ts';
import { GROUPS, allowed, groupsOn, nextClock, parseCommand, parseStamp, stamp, type Access, type Group } from './commands.ts';

const NOW = new Date(2026, 2, 1, 15, 0); // 1 March 2026, 3 pm
const said = (s: string) => parseCommand(s, NOW);

test('simple commands are understood on the phone', () => {
  const cases: [string, string, object][] = [
    ['Open WhatsApp.', 'phone_open_app', { name: 'WhatsApp' }],
    ['hey Ultron, can you open the camera app please', 'phone_open_app', { name: 'the camera app' }],
    ['open youtube on my phone', 'phone_open_app', { name: 'youtube' }],
    ['open settings', 'phone_open_settings', { page: 'main' }],
    ['open Wi-Fi settings', 'phone_open_settings', { page: 'wifi' }],
    ['turn on bluetooth', 'phone_switch', { what: 'bluetooth', on: true }],
    ['turn the wifi off', 'phone_switch', { what: 'wifi', on: false }],
    ['Set an alarm for 7:30 am', 'phone_alarm', { hour: 7, minute: 30, label: '' }],
    ['set alarm at 6 p.m. called gym', 'phone_alarm', { hour: 18, minute: 0, label: 'gym' }],
    ['wake me up at 7', 'phone_alarm', { hour: 7, minute: 0, label: 'Wake up' }],
    ['set a timer for 10 minutes', 'phone_timer', { seconds: 600 }],
    ['start a 2 hour timer', 'phone_timer', { seconds: 7200 }],
    ['remind me in 20 minutes to check the oven', 'phone_reminders', { action: 'create', text: 'check the oven', at: '2026-03-01 15:20' }],
    ['remind me to call mom at 5 pm', 'phone_reminders', { action: 'create', text: 'call mom', at: '2026-03-01 17:00' }],
    ['remind me to stretch in an hour', 'phone_reminders', { action: 'create', text: 'stretch', at: '2026-03-01 16:00' }],
    ['brightness 40%', 'phone_brightness', { level: 40 }],
    ["what's my battery", 'phone_status', {}],
    ['call Mom', 'phone_call', { to: 'Mom' }],
    ['Ultron, clean my phone', 'phone_clean', {}],
    ['free up some space on my phone', 'phone_clean', {}],
    ['find duplicate photos', 'phone_clean', {}],
    ["what's filling my phone?", 'phone_storage', {}],
    ['how much storage is left', 'phone_storage', {}],
    ['show my unused apps', 'phone_apps', { action: 'list', sort: 'unused' }],
    ["which apps I don't use", 'phone_apps', { action: 'list', sort: 'unused' }],
    ['uninstall Candy Crush', 'phone_apps', { action: 'uninstall', name: 'Candy Crush' }],
    ['call +91 98765 43210', 'phone_call', { to: '+91 98765 43210' }],
    ['call माँ', 'phone_call', { to: 'माँ' }],
  ];
  for (const [text, name, args] of cases) assert.deepEqual(said(text), { name, args }, text);
});

test('questions about a slow phone and its battery', () => {
  const speed = (part: string) => ({ name: 'phone_speed', args: { part } });
  for (const [part, texts] of Object.entries({
    processor: ['why is my phone so slow?', 'why is my phone getting hot', "what's slowing my phone down", 'what is slowing down my phone', 'speed up my phone', 'make my phone faster', 'boost my phone', "what's using my processor", 'which apps are using the most CPU'],
    memory: ['boost my RAM', 'clear RAM', 'free up some memory', "what's using my memory", 'which apps use the most memory', 'which apps are running in the background'],
    battery: ["what's draining my battery", 'what is using up my battery', 'which app is draining the battery', 'which apps use the most battery', 'why is my battery draining so fast', 'battery usage', "what's eating my phone's battery"],
  })) for (const text of texts) assert.deepEqual(said(text), speed(part), text);
  // These stay what they were.
  assert.equal(said("what's my battery")?.name, 'phone_status');
  assert.equal(said('open battery settings')?.name, 'phone_open_settings');
  assert.equal(said('which apps can use my camera')?.name, 'phone_app_access');
  for (const text of ['why is my computer slow', 'why is the sky blue', 'clear my memory of him', 'what is using a lever called']) assert.equal(said(text), null, text);
});

test('any installed app opens, and only those', () => {
  const has = (name: string) => ['Candy Crush', 'माय जियो'].includes(name);
  assert.deepEqual(parseCommand('open Candy Crush', NOW, has), { name: 'phone_open_app', args: { name: 'Candy Crush' } });
  assert.deepEqual(parseCommand('open माय जियो', NOW, has), { name: 'phone_open_app', args: { name: 'माय जियो' } });
  assert.equal(parseCommand('open notepad', NOW, has), null);
});

test('apps and switches are controlled by name', () => {
  const has = (name: string) => ['Candy Crush', 'WhatsApp'].includes(name);
  const apps = (action: string, name = 'Candy Crush') => ({ name: 'phone_apps', args: { action, name } });
  const flip = (what: string, on: boolean) => ({ name: 'phone_switch', args: { what, on } });
  for (const [text, want] of [
    ['freeze Candy Crush', apps('freeze')], ['unfreeze Candy Crush', apps('unfreeze')], ['Ultron, close WhatsApp', apps('stop', 'WhatsApp')],
    ['force stop the Candy Crush app', apps('stop')], ['limit Candy Crush', apps('limit')], ['stop Candy Crush from running in the background', apps('limit')],
    ["don't let Candy Crush run in the background", apps('limit')], ['let Candy Crush run in the background', apps('unlimit')],
    ['clear all caches', { name: 'phone_clear_caches', args: {} }], ['clear the app cache', { name: 'phone_clear_caches', args: {} }],
    ['turn off wifi', flip('wifi', false)], ['turn on the Wi-Fi', flip('wifi', true)], ['switch my bluetooth off', flip('bluetooth', false)],
    ['disable bluetooth', flip('bluetooth', false)], ['enable mobile data', flip('mobile_data', true)],
    ['turn on airplane mode', flip('airplane_mode', true)], ['turn on the flashlight', flip('flashlight', true)], ['torch off', flip('flashlight', false)],
    ['switch on dark mode', flip('dark_mode', true)], ['turn off battery saver', flip('battery_saver', false)], ['turn off location', flip('location', false)],
    ['turn on hotspot', { name: 'phone_open_settings', args: { page: 'hotspot', flip: true } }],
  ] as const) assert.deepEqual(parseCommand(text, NOW, has), want, text);
  for (const text of ['close the door', 'freeze', 'stop WhatsApp', 'kill the lights', 'limit my spending', 'freeze Solitaire', 'clear my mind']) assert.equal(parseCommand(text, NOW, has), null, text);
});

test('what apps may use', () => {
  const here = (s: string) => parseCommand(s, NOW, (n) => ['candy crush', 'chrome'].includes(n.toLowerCase()));
  const net = (action: string, name = 'Candy Crush') => ({ name: 'phone_app_access', args: { action, name } });
  for (const s of ['block internet for Candy Crush', 'block Candy Crush from the internet', 'turn off the internet for Candy Crush', 'cut off Candy Crush from the internet', 'block internet access for the Candy Crush app'])
    assert.deepEqual(here(s), net('block_internet'), s);
  for (const s of ['allow internet for Candy Crush', 'unblock the internet for Candy Crush', 'let Candy Crush use the internet', 'turn on internet for Candy Crush']) assert.deepEqual(here(s), net('allow_internet'), s);
  const take = (permission: string, name = 'Candy Crush') => ({ name: 'phone_app_access', args: { action: 'take_away', permission, name } });
  assert.deepEqual(here("don't let Candy Crush use my camera"), take('camera'));
  assert.deepEqual(here('stop Chrome from using my location'), take('location', 'Chrome'));
  assert.deepEqual(here('remove microphone access from Candy Crush'), take('microphone'));
  for (const s of ['which apps can use my camera?', 'what apps have access to my camera', 'which apps have camera permission']) assert.deepEqual(here(s), { name: 'phone_app_access', args: { action: 'who_can_use', permission: 'camera' } }, s);
  for (const s of ['show bloatware', 'remove bloatware', 'remove all the pre-installed apps', 'show me the built-in apps']) assert.deepEqual(here(s), { name: 'phone_clean', args: { what: 'built_in_apps' } }, s);
  for (const s of ['block internet for my neighbour', 'which apps can fly', "don't let my brother use my camera", 'take the milk from the fridge', 'give Candy Crush my camera']) assert.equal(here(s), null, s);
});

test('a web search is only for a search', () => {
  for (const [text, query] of [['search for cheap flights to Goa', 'cheap flights to Goa'], ['google cricket score', 'cricket score'], ['look up dal recipe', 'dal recipe']] as const)
    assert.deepEqual(parseCommand(text, NOW), { name: 'phone_web_search', args: { query } }, text);
  for (const text of ['search my contacts for Ravi', 'look at my calendar', 'look in my files', 'search']) assert.equal(parseCommand(text, NOW), null, text);
});

test('everything else is left to the brain', () => {
  for (const text of [
    'open chrome on my pc', 'open notepad', 'open whatsapp and message Ravi', 'turn off my PC', 'turn on the lights',
    'call me boss', 'call the bank', 'call it a day', 'call Ravi and tell him I am late', 'set an alarm', 'set an alarm for 25',
    'what is the time', 'remind me about the meeting', 'how does a battery work', 'delete Ravi from my contacts', '',
    'uninstall it', 'uninstall chrome on my pc', 'clean my pc', 'delete my photos', 'delete the app Ravi sent', 'what is taking so long',
  ]) assert.equal(said(text), null, text);
});

test('clock times land on the next moment they can mean', () => {
  const at = (t: string, morning = false) => {
    const d = nextClock(t, NOW, morning);
    return d && stamp(d);
  };
  assert.equal(at('7'), '2026-03-01 19:00');
  assert.equal(at('7', true), '2026-03-02 07:00');
  assert.equal(at('2'), '2026-03-02 02:00');
  assert.equal(at('12'), '2026-03-02 00:00');
  assert.equal(at('12 am'), '2026-03-02 00:00');
  assert.equal(at('12 pm'), '2026-03-02 12:00');
  assert.equal(at('noon'), '2026-03-02 12:00');
  assert.equal(at('19:05'), '2026-03-01 19:05');
  for (const bad of ['24', '7:61', '13 pm', '0 am', 'soon']) assert.equal(at(bad), null, bad);
});

test('dates from the brain are checked', () => {
  assert.equal(stamp(parseStamp('2026-03-01T18:30:00')!), '2026-03-01 18:30');
  assert.equal(stamp(parseStamp('2026-03-01')!), '2026-03-01 00:00');
  for (const bad of ['2026-02-31 10:00', '2026-13-01', '2026-03-01 25:00', 'tomorrow', null, 5]) assert.equal(parseStamp(bad), null, String(bad));
});

test('a switched-off group is really off', () => {
  const access = { apps: true, alarms: false, contacts: true } as Access;
  assert.deepEqual(groupsOn(access), ['apps', 'contacts']);
  assert.ok(allowed('phone_contacts', access) && !allowed('phone_alarm', access) && !allowed('phone_call', access));
  assert.ok(!allowed('constructor', access) && !allowed('', access));
});

test('every tool is described, in the group that can switch it off', () => {
  for (const [group, names] of Object.entries(GROUPS)) assert.deepEqual(TOOLS[group as Group].map((t) => t.function.name).sort(), [...names].sort(), group);
  for (const t of toolsFor(Object.keys(GROUPS) as Group[])) for (const need of t.function.parameters.required) assert.ok(need in t.function.parameters.properties, `${t.function.name} ${need}`);
  assert.deepEqual(toolsFor(['location']).map((t) => t.function.name), ['phone_location']);
});

test('apps are found by their everyday names', () => {
  assert.equal(findApp('My WhatsApp app')?.android?.[0], 'com.whatsapp');
  assert.equal(findApp('notepad'), undefined);
  assert.equal(findApp('!!'), undefined);
});

test('buttons of the phone itself', () => {
  const press = (button: string) => ({ name: 'phone_press', args: { button } });
  for (const [text, button] of [
    ['go home', 'home'], ['go to the home screen', 'home'], ['go back', 'back'], ['back', 'back'], ['scroll down', 'scroll_down'], ['Ultron, scroll up a bit', 'scroll_up'],
    ['take a screenshot', 'screenshot'], ['lock the phone', 'lock'], ['show my notifications', 'notifications'], ['recent apps', 'recent_apps'],
  ]) assert.deepEqual(parseCommand(text, NOW), press(button), text);
  for (const text of ['take me home from the office', 'scroll down and like the first video', 'go back to the chat with Asha', 'lock the door']) assert.equal(parseCommand(text, NOW), null, text);
});
