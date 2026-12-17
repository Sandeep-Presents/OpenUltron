/**
 * Apps Ultron can open by name. A phone does not tell an app what else is
 * installed, so the names are listed here: Android opens the package, an iPhone
 * the app's own link. Anything else on Android is found by the name under its icon.
 */
import type { Permission } from './care';
type App = { names: string[]; android?: string[]; ios?: string };

const APPS: App[] = [
  { names: ['whatsapp', 'whats app'], android: ['com.whatsapp', 'com.whatsapp.w4b'], ios: 'whatsapp://' },
  { names: ['whatsapp business'], android: ['com.whatsapp.w4b'], ios: 'whatsapp-smb://' },
  { names: ['telegram'], android: ['org.telegram.messenger'], ios: 'tg://' },
  { names: ['signal'], android: ['org.thoughtcrime.securesms'], ios: 'sgnl://' },
  { names: ['messenger', 'facebook messenger'], android: ['com.facebook.orca'], ios: 'fb-messenger://' },
  { names: ['discord'], android: ['com.discord'], ios: 'discord://' },
  { names: ['slack'], android: ['com.Slack'], ios: 'slack://' },
  { names: ['teams', 'microsoft teams'], android: ['com.microsoft.teams'], ios: 'msteams://' },
  { names: ['zoom'], android: ['us.zoom.videomeetings'], ios: 'zoomus://' },
  { names: ['google meet', 'meet'], android: ['com.google.android.apps.tachyon', 'com.google.android.apps.meetings'], ios: 'gmeet://' },
  { names: ['skype'], android: ['com.skype.raider'], ios: 'skype://' },
  { names: ['messages', 'sms', 'google messages'], android: ['com.google.android.apps.messaging', 'com.samsung.android.messaging', 'com.android.mms'], ios: 'sms:' },
  { names: ['instagram', 'insta'], android: ['com.instagram.android'], ios: 'instagram://' },
  { names: ['facebook'], android: ['com.facebook.katana', 'com.facebook.lite'], ios: 'fb://' },
  { names: ['twitter', 'x'], android: ['com.twitter.android'], ios: 'twitter://' },
  { names: ['snapchat'], android: ['com.snapchat.android'], ios: 'snapchat://' },
  { names: ['linkedin'], android: ['com.linkedin.android'], ios: 'linkedin://' },
  { names: ['reddit'], android: ['com.reddit.frontpage'], ios: 'reddit://' },
  { names: ['pinterest'], android: ['com.pinterest'], ios: 'pinterest://' },
  { names: ['threads'], android: ['com.instagram.barcelona'], ios: 'barcelona://' },
  { names: ['tiktok'], android: ['com.zhiliaoapp.musically'], ios: 'snssdk1233://' },
  { names: ['youtube'], android: ['com.google.android.youtube'], ios: 'youtube://' },
  { names: ['youtube music'], android: ['com.google.android.apps.youtube.music'], ios: 'youtubemusic://' },
  { names: ['spotify'], android: ['com.spotify.music'], ios: 'spotify://' },
  { names: ['netflix'], android: ['com.netflix.mediaclient'], ios: 'nflx://' },
  { names: ['prime video', 'amazon prime'], android: ['com.amazon.avod.thirdpartyclient'], ios: 'aiv://' },
  { names: ['hotstar', 'jiohotstar', 'disney plus hotstar'], android: ['in.startv.hotstar'], ios: 'hotstar://' },
  { names: ['vlc'], android: ['org.videolan.vlc'], ios: 'vlc://' },
  { names: ['chrome', 'google chrome', 'browser'], android: ['com.android.chrome'], ios: 'googlechrome://' },
  { names: ['firefox'], android: ['org.mozilla.firefox'], ios: 'firefox://' },
  { names: ['google'], android: ['com.google.android.googlequicksearchbox'], ios: 'google://' },
  { names: ['gmail', 'mail', 'email'], android: ['com.google.android.gm'], ios: 'googlegmail://' },
  { names: ['outlook'], android: ['com.microsoft.office.outlook'], ios: 'ms-outlook://' },
  { names: ['google maps', 'maps'], android: ['com.google.android.apps.maps'], ios: 'maps://' },
  { names: ['google drive', 'drive'], android: ['com.google.android.apps.docs'], ios: 'googledrive://' },
  { names: ['google docs', 'docs'], android: ['com.google.android.apps.docs.editors.docs'], ios: 'googledocs://' },
  { names: ['google sheets', 'sheets'], android: ['com.google.android.apps.docs.editors.sheets'], ios: 'googlesheets://' },
  { names: ['google photos', 'photos', 'gallery'], android: ['com.google.android.apps.photos', 'com.sec.android.gallery3d'], ios: 'photos-redirect://' },
  { names: ['google keep', 'keep', 'keep notes'], android: ['com.google.android.keep'], ios: 'comgooglekeep://' },
  { names: ['notion'], android: ['notion.id'], ios: 'notion://' },
  { names: ['calendar', 'google calendar'], android: ['com.google.android.calendar', 'com.samsung.android.calendar'], ios: 'calshow://' },
  { names: ['clock', 'alarms'], android: ['com.google.android.deskclock', 'com.sec.android.app.clockpackage', 'com.oneplus.deskclock', 'com.coloros.alarmclock', 'com.android.deskclock'] },
  { names: ['calculator'], android: ['com.google.android.calculator', 'com.sec.android.app.popupcalculator', 'com.miui.calculator', 'com.oneplus.calculator', 'com.coloros.calculator'] },
  { names: ['camera'], android: ['com.google.android.GoogleCamera', 'com.sec.android.app.camera', 'com.android.camera', 'com.oneplus.camera', 'com.oplus.camera', 'com.android.camera2'] },
  { names: ['contacts'], android: ['com.google.android.contacts', 'com.samsung.android.app.contacts'] },
  { names: ['phone', 'dialer', 'dialler'], android: ['com.google.android.dialer', 'com.samsung.android.dialer'] },
  { names: ['files', 'file manager', 'my files'], android: ['com.google.android.apps.nbu.files', 'com.sec.android.app.myfiles', 'com.mi.android.globalFileexplorer'], ios: 'shareddocuments://' },
  { names: ['play store', 'google play'], android: ['com.android.vending'] },
  { names: ['app store'], ios: 'itms-apps://' },
  { names: ['paytm'], android: ['net.one97.paytm'], ios: 'paytmmp://' },
  { names: ['phonepe', 'phone pe'], android: ['com.phonepe.app'], ios: 'phonepe://' },
  { names: ['google pay', 'gpay', 'g pay'], android: ['com.google.android.apps.nbu.paisa.user', 'com.google.android.apps.walletnfcrel'], ios: 'gpay://' },
  { names: ['amazon'], android: ['in.amazon.mShop.android.shopping', 'com.amazon.mShop.android.shopping'], ios: 'com.amazon.mobile.shopping://' },
  { names: ['flipkart'], android: ['com.flipkart.android'], ios: 'flipkart://' },
  { names: ['myntra'], android: ['com.myntra.android'], ios: 'myntra://' },
  { names: ['swiggy'], android: ['in.swiggy.android'], ios: 'swiggy://' },
  { names: ['zomato'], android: ['com.application.zomato'], ios: 'zomato://' },
  { names: ['uber'], android: ['com.ubercab'], ios: 'uber://' },
  { names: ['ola'], android: ['com.olacabs.customer'], ios: 'olacabs://' },
  { names: ['truecaller'], android: ['com.truecaller'], ios: 'truecaller://' },
  { names: ['github'], android: ['com.github.android'], ios: 'github://' },
  { names: ['chatgpt', 'chat gpt'], android: ['com.openai.chatgpt'], ios: 'chatgpt://' },
  { names: ['claude'], android: ['com.anthropic.claude'], ios: 'claude://' },
];

const plain = (name: string) =>
  name.toLowerCase().replace(/^(the|my)\s+/, '').replace(/\s+app$/, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

export function findApp(name: string): App | undefined {
  const n = plain(name);
  return n ? APPS.find((a) => a.names.includes(n)) : undefined;
}

/** Android settings pages. Where there are two, the first is the quick panel with the switch itself (Android 10+). */
export const SETTINGS_PAGES: Record<string, { name: string; words: string[]; android: string[] }> = {
  main: { name: 'Settings', words: ['settings', 'phone settings', 'phone'], android: [] },
  wifi: { name: 'Wi-Fi', words: ['wifi', 'wi fi'], android: ['android.settings.panel.action.WIFI', 'android.settings.WIFI_SETTINGS'] },
  bluetooth: { name: 'Bluetooth', words: ['bluetooth'], android: ['android.settings.BLUETOOTH_SETTINGS'] },
  mobile_data: {
    name: 'Mobile data', words: ['mobile data', 'data', 'cellular', 'internet', 'network'],
    android: ['android.settings.panel.action.INTERNET_CONNECTIVITY', 'android.settings.DATA_ROAMING_SETTINGS'],
  },
  hotspot: { name: 'Hotspot', words: ['hotspot', 'personal hotspot', 'tethering'], android: ['android.settings.TETHER_SETTINGS', 'android.settings.WIRELESS_SETTINGS'] },
  airplane_mode: { name: 'Airplane mode', words: ['airplane mode', 'aeroplane mode', 'flight mode'], android: ['android.settings.AIRPLANE_MODE_SETTINGS'] },
  location: { name: 'Location', words: ['location', 'gps'], android: ['android.settings.LOCATION_SOURCE_SETTINGS'] },
  display: { name: 'Display', words: ['display', 'dark mode', 'night mode', 'screen'], android: ['android.settings.DISPLAY_SETTINGS'] },
  sound: { name: 'Sound', words: ['sound', 'volume', 'ringtone'], android: ['android.settings.SOUND_SETTINGS'] },
  do_not_disturb: { name: 'Do Not Disturb', words: ['do not disturb', 'dnd', 'silent mode'], android: ['android.settings.ZEN_MODE_SETTINGS', 'android.settings.SOUND_SETTINGS'] },
  battery: { name: 'Battery', words: ['battery usage', 'battery use', 'battery settings', 'battery page'], android: ['android.intent.action.POWER_USAGE_SUMMARY'] },
  battery_saver: { name: 'Battery saver', words: ['battery saver', 'battery', 'power saving', 'low power mode'], android: ['android.settings.BATTERY_SAVER_SETTINGS'] },
  storage: { name: 'Storage', words: ['storage'], android: ['android.settings.INTERNAL_STORAGE_SETTINGS'] },
  apps: { name: 'Apps', words: ['apps', 'app', 'applications'], android: ['android.settings.APPLICATION_SETTINGS'] },
  notifications: { name: 'Notifications', words: ['notifications', 'notification'], android: ['android.settings.ALL_APPS_NOTIFICATION_SETTINGS', 'android.settings.APPLICATION_SETTINGS'] },
  security: { name: 'Security', words: ['security', 'fingerprint', 'screen lock'], android: ['android.settings.SECURITY_SETTINGS'] },
  accessibility: { name: 'Accessibility', words: ['accessibility'], android: ['android.settings.ACCESSIBILITY_SETTINGS'] },
  date_time: { name: 'Date and time', words: ['date and time', 'date', 'time'], android: ['android.settings.DATE_SETTINGS'] },
  keyboard: { name: 'Keyboard', words: ['keyboard', 'keyboards'], android: ['android.settings.INPUT_METHOD_SETTINGS'] },
  nfc: { name: 'NFC', words: ['nfc'], android: ['android.settings.panel.action.NFC', 'android.settings.NFC_SETTINGS'] },
  ultron: { name: "Ultron's permissions", words: ['ultron', 'ultrons', 'your'], android: [] },
};

/** What people call the things an app may use. */
const PERMISSION_WORDS: [RegExp, Permission][] = [
  [/^(?:location|gps|where i am)$/i, 'location'],
  [/^cameras?$/i, 'camera'],
  [/^(?:microphone|mic)$/i, 'microphone'],
  [/^(?:contacts|address book)$/i, 'contacts'],
  [/^(?:(?:text )?messages|texts|sms)$/i, 'sms'],
  [/^(?:call (?:log|history|list))$/i, 'call_log'],
  [/^(?:photos|pictures|images|videos|gallery|files|storage|photos and files)$/i, 'files'],
  [/^calendar$/i, 'calendar'],
  [/^nearby devices$/i, 'nearby'],
];
export const findPermission = (words: string): Permission | null => PERMISSION_WORDS.find(([p]) => p.test(words.trim()))?.[1] ?? null;

export function findSettingsPage(words: string): string | undefined {
  const w = plain(words.replace(/-/g, ' '));
  return Object.keys(SETTINGS_PAGES).find((k) => SETTINGS_PAGES[k].words.includes(w));
}
