import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCommand } from './commands.ts';
import { firstVideo, searchLink } from './play.ts';

const NOW = new Date(2026, 2, 1, 12, 0);
const has = (app: string) => ['youtube', 'spotify', 'jiosaavn', 'candy crush'].includes(app.toLowerCase());
const said = (t: string) => parseCommand(t, NOW, has);
const play = (what: string, app?: string) => ({ name: 'phone_play', args: { what, ...(app ? { app } : {}) } });
const search = (app: string, query: string) => ({ name: 'phone_search_in_app', args: { app, query } });

test('a song is played, not just the app opened', () => {
  for (const [t, command] of [
    ['Open the youtube and play a song Lonely by akon', play('Lonely by akon', 'youtube')],
    ['open YouTube and play Lonely by Akon', play('Lonely by Akon', 'YouTube')],
    ['Hey Ultron, open youtube, play the song called Lonely please', play('Lonely', 'youtube')],
    ['play Lonely by Akon on YouTube', play('Lonely by Akon', 'YouTube')],
    ['play तुम ही हो on spotify', play('तुम ही हो', 'spotify')],
    ['go to JioSaavn and play Kesariya', play('Kesariya', 'JioSaavn')],
    ['play Lonely by Akon', play('Lonely by Akon')],
    ['play the song Lonely', play('Lonely')],
    ['play me a video of cute cats', play('cute cats')],
    ['play Lonely', play('Lonely')],
    ['Open the YouTube and play a song, Lonely by Akon.', play('Lonely by Akon', 'YouTube')],
    ['open youtube & play lonely', play('lonely', 'youtube')],
    ['open youtube play lonely by akon', play('lonely by akon', 'youtube')],
    ['Play a song lonely from Akon on YouTube', play('lonely from Akon', 'YouTube')],
    ['play Dancing in the Dark on spotify', play('Dancing in the Dark', 'spotify')],
    ['play songs by Arijit Singh on spotify', play('Arijit Singh', 'spotify')],
  ] as const) assert.deepEqual(said(t), command, t);
});

test('what only sounds like playing a song is left to the AI', () => {
  for (const t of ['play a game with me', 'play chess with me', 'play it', 'play that again', 'play store', 'open the Google Play Store', 'play next', 'play some music', 'play something nice and then set an alarm for seven in the morning tomorrow', 'open Candy Crush and play'])
    assert.notEqual(said(t)?.name, 'phone_play', t);
});

test('a search goes to the app that was named', () => {
  for (const [t, command] of [
    ['open youtube and search for lonely akon', search('youtube', 'lonely akon')],
    ['search lonely akon on YouTube', search('YouTube', 'lonely akon')],
    ['search on youtube for lonely', search('youtube', 'lonely')],
    ['search for running shoes in amazon', search('amazon', 'running shoes')],
    ['open the play store and look for Shizuku', search('play store', 'Shizuku')],
  ] as const) assert.deepEqual(said(t), command, t);
  assert.equal(said('search for hotels in Goa')?.name, 'phone_web_search');
});

test('what plays can be paused, skipped and made louder', () => {
  const media = (action: string, level?: number) => ({ name: 'phone_media', args: { action, ...(level === undefined ? {} : { level }) } });
  for (const [t, command] of [
    ['pause', media('pause')], ['stop the music', media('pause')], ['pause the song', media('pause')], ['resume the music', media('play')],
    ['next song', media('next')], ['next', media('next')], ['play next', media('next')], ['skip this song', media('next')], ['play the previous song', media('previous')], ['play the next song', media('next')],
    ['volume up', media('louder')], ['turn down the volume', media('quieter')], ['turn the volume up', media('louder')],
    ['set the volume to 40%', media('volume', 40)], ['mute', media('volume', 0)],
  ] as const) assert.deepEqual(said(t), command, t);
});

test('the first video is read from the search page', () => {
  const video = (id: string, title: string) => `{"videoRenderer":{"videoId":"${id}","thumbnail":{},"title":{"runs":[{"text":"${title}"}]},"ownerText":{"runs":[{"text":"Akon"}]}}}`;
  const page = `<script>var ytInitialData = {"contents":[{"adSlotRenderer":{}},${video('6EEW-9NDM5k', 'Akon \\u0026 \\"Lonely\\"')},${video('AAAAAAAAAAA', 'Other')}]}</script>`;
  assert.deepEqual(firstVideo(page), { id: '6EEW-9NDM5k', title: 'Akon & "Lonely"', channel: 'Akon' });
  assert.deepEqual(firstVideo('{"videoRenderer":{"videoId":"6EEW-9NDM5k"}}'), { id: '6EEW-9NDM5k', title: '', channel: '' });
  for (const none of ['', '<html>Before you continue to YouTube</html>', '"videoRenderer":{"videoId":"../evil"}']) assert.equal(firstVideo(none), null);
});

test('search links carry only the encoded words', () => {
  assert.equal(searchLink('YouTube', 'a&b=c #1'), 'https://www.youtube.com/results?search_query=a%26b%3Dc%20%231');
  assert.equal(searchLink('amazon', 'shoes', 'in.amazon.mShop.android.shopping'), 'https://www.amazon.in/s?k=shoes');
  assert.equal(searchLink('whatsapp', 'Asha'), null);
});
