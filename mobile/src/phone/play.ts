/** Playing and searching in other apps, through the links and commands those apps offer for it. */
import { findApp } from './apps.ts';

export type Video = { id: string; title: string; channel: string };

/** Videos only, so the first hit is one that can play. */
export const videoSearch = (what: string) => `https://www.youtube.com/results?sp=EgIQAQ%253D%253D&search_query=${encodeURIComponent(what)}`;
export const watch = (id: string) => `https://www.youtube.com/watch?v=${id}`;

const quoted = (s: string | undefined) => {
  try {
    return s ? (JSON.parse(`"${s}"`) as string) : '';
  } catch {
    return '';
  }
};

/** The first video on YouTube's search page, or null when the page has none or has changed. */
export function firstVideo(page: string): Video | null {
  const at = page.search(/"videoRenderer":\{"videoId":"[\w-]{11}"/);
  if (at < 0) return null;
  const next = page.indexOf('"videoRenderer":', at + 10);
  const part = page.slice(at, next < 0 ? at + 40_000 : next);
  return {
    id: part.match(/"videoId":"([\w-]{11})"/)![1],
    title: quoted(part.match(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/)?.[1]),
    channel: quoted(part.match(/"ownerText":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/)?.[1]),
  };
}

/** Where an app shows what was searched for. *id* is the installed app. */
const SEARCH: [string, (q: string, id: string) => string][] = [
  ['youtube', (q) => `https://www.youtube.com/results?search_query=${q}`],
  ['youtube music', (q) => `https://music.youtube.com/search?q=${q}`],
  ['spotify', (q) => `spotify:search:${q}`],
  ['play store', (q) => `market://search?q=${q}`],
  ['amazon', (q, id) => `https://www.amazon.${id.startsWith('in.') ? 'in' : 'com'}/s?k=${q}`],
  ['flipkart', (q) => `https://www.flipkart.com/search?q=${q}`],
  ['netflix', (q) => `https://www.netflix.com/search?q=${q}`],
  ['twitter', (q) => `https://x.com/search?q=${q}`],
  ['reddit', (q) => `https://www.reddit.com/search/?q=${q}`],
  ['pinterest', (q) => `https://www.pinterest.com/search/pins/?q=${q}`],
  ['google maps', (q) => `geo:0,0?q=${q}`],
  ['chrome', (q) => `https://www.google.com/search?q=${q}`],
  ['google', (q) => `https://www.google.com/search?q=${q}`],
];

/** The link for a search in the app called *name*, or null when it has none that is known. */
export function searchLink(name: string, query: string, id = ''): string | null {
  const app = findApp(name);
  const hit = app && SEARCH.find(([n]) => findApp(n) === app);
  return hit ? hit[1](encodeURIComponent(query), id) : null;
}
