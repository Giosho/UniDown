import { cleanArtist } from '@/discography';
import { search, type Result } from '@/online';
import { itemArtist, itemKey, itemTitle, type Item } from '@/queue';

// shortcut: "similar" means more by the artists you just played (YouTube search); a real related-songs lookup
// would bring in other artists too.

/** Songs to play after the list ends: more by its last artists, none it already has. */
export async function radioAfter(items: Item[]): Promise<Item[]> {
  const artists = [...new Set(items.slice(-5).reverse().map((i) => cleanArtist(itemArtist(i))).filter(Boolean))].slice(0, 2);
  const found = await Promise.all(artists.map((a) => search(a, true).catch((): Result[] => [])));
  return pickRadio(found, items);
}

/** Up to 5 from each search, taking turns, songs-length only, nothing the list has. */
export function pickRadio(found: Result[][], have: Item[]): Item[] {
  const keys = new Set(have.map(itemKey));
  const titles = new Set(have.map((i) => itemTitle(i).toLowerCase()));
  const lists = found.map((rs) =>
    rs.filter((r) => r.duration >= 60 && r.duration <= 600 && !keys.has(`yt:${r.id}`) && !titles.has(r.title.toLowerCase())).slice(0, 5),
  );
  const out: Item[] = [];
  for (let k = 0; k < 5; k++) for (const l of lists) if (l[k] && !out.some((o) => itemKey(o) === `yt:${l[k].id}`)) out.push({ kind: 'online', r: l[k] });
  return out;
}

if (__DEV__) {
  const r = (id: string, duration = 200): Result => ({ id, url: '', title: id, artist: 'A', duration });
  const got = pickRadio([[r('a'), r('b'), r('long', 3600)], [r('c'), r('a')]], [{ kind: 'online', r: r('b') }]).map(itemKey);
  console.assert(got.join() === 'yt:a,yt:c', 'radio: takes turns, skips what the list has, long videos and twins');
}
