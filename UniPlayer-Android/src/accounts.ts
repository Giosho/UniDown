// Bands and people by their YouTube account, for those Apple's catalog doesn't have or mixes up with others of that name.
import { cleanArtist, sameName, type Album, type Artist, type Track } from '@/discography';
import { askYouTube, findAll, parseQuick, search, seconds, text, type Result, type Text } from '@/online';

type Picture = { url: string }[];
type Channel = { channelId: string; title?: Text; thumbnail?: { thumbnails?: Picture }; subscriberCountText?: Text; videoCountText?: Text };
type Part = { text?: { content?: string; commandRuns?: { onTap?: { innertubeCommand?: { browseEndpoint?: { browseId?: string } } } }[] } };
type Lockup = {
  contentId?: string;
  contentType?: string;
  contentImage?: unknown;
  metadata?: { lockupMetadataViewModel?: { title?: { content?: string }; metadata?: { contentMetadataViewModel?: { metadataRows?: { metadataParts?: Part[] }[] } } } };
};
export type Page = { albums: Album[]; songs: Track[]; cover: string };

const biggest = (p?: Picture) => (p?.at(-1)?.url ?? '').replace(/^\/\//, 'https://');
const isTopic = (name: string) => / - Topic$/.test(name); // the page YouTube itself makes for an artist, with their albums

/** The accounts with a name like this, those called exactly that first and YouTube's own artist pages before the rest. */
export async function accountsLike(name: string): Promise<Artist[]> {
  return parseAccounts(await askYouTube('search', { query: name, params: 'EgIQAg==' }), name); // params: accounts only
}

export function parseAccounts(json: unknown, name: string): Artist[] {
  const rank = (c: Channel) => Number(sameName(cleanArtist(text(c.title)), name)) * 2 + Number(isTopic(text(c.title)));
  return findAll<Channel>(json, 'channelRenderer')
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 10)
    .map((c) => ({
      id: c.channelId,
      name: cleanArtist(text(c.title)),
      about: [isTopic(text(c.title)) && 'Albums', text(c.subscriberCountText), text(c.videoCountText)].filter(Boolean).join(' · '),
      cover: biggest(c.thumbnail?.thumbnails),
    }));
}

/** What is on an account: its albums, if YouTube made it as an artist's page, and its songs, most played first. */
export async function accountPage(id: string, name: string): Promise<Page> {
  // "UULP" and the rest of the account's id is YouTube's own list of its most played videos.
  // shortcut: the first 100 of them, and the albums on the account's front page; ask for the next part when that is too few.
  const [front, list] = await Promise.allSettled([askYouTube('browse', { browseId: id }), askYouTube('browse', { browseId: `VLUULP${id.slice(2)}` })]);
  const page = front.status === 'fulfilled' ? front.value : undefined;
  const albums = parseAlbumLockups(page);
  let songs = list.status === 'fulfilled' ? parseVideos(list.value) : [];
  if (!albums.length && !songs.length) songs = (await search(name)).filter((r) => r.channel === id); // YouTube changed these pages
  if (!albums.length && !songs.length) throw new Error(`No songs were found on ${name}'s account.`);
  const [about] = findAll<{ avatar?: { thumbnails?: Picture } }>(page, 'channelMetadataRenderer');
  return { albums, songs: asTracks(songs), cover: biggest(about?.avatar?.thumbnails) };
}

/** The songs of an album on YouTube. */
export async function accountTracks(albumId: string): Promise<Track[]> {
  return asTracks(parseVideos(await askYouTube('browse', { browseId: `VL${albumId}` })));
}

const asTracks = (videos: Result[]) => videos.map((r, i): Track => ({ number: i + 1, title: r.title, artist: cleanArtist(r.artist), duration: r.duration, video: r }));
const lockups = (json: unknown, type: string) => findAll<Lockup>(json, 'lockupViewModel').filter((l) => l.contentId && l.contentType === `LOCKUP_CONTENT_TYPE_${type}`);
const titleOf = (l: Lockup) => l.metadata?.lockupMetadataViewModel?.title?.content ?? '';

export function parseAlbumLockups(json: unknown): Album[] {
  return lockups(json, 'ALBUM').map((l) => ({ id: l.contentId!, name: titleOf(l), year: '', cover: biggest(findAll<Picture>(l.contentImage, 'sources').find((s) => s[0]?.url)) }));
}

/** The videos on a playlist's page, in YouTube's new layout or its old one. */
export function parseVideos(json: unknown): Result[] {
  const videos = lockups(json, 'VIDEO').flatMap((l) => {
    const length = findAll<{ text?: string }>(l.contentImage, 'thumbnailBadgeViewModel').find((b) => /^\d+(:\d\d)+$/.test(b.text ?? ''))?.text;
    const by = l.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text;
    if (!length) return []; // a live stream
    const channel = by?.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint?.browseId;
    return [{ id: l.contentId!, url: `https://www.youtube.com/watch?v=${l.contentId}`, title: titleOf(l), artist: by?.content ?? '', duration: seconds(length), channel }];
  });
  return videos.length ? videos : parseQuick(json);
}

if (__DEV__) {
  const channel = (channelId: string, title: string) => ({ channelRenderer: { channelId, title: { simpleText: title }, thumbnail: { thumbnails: [{ url: '//x/s' }, { url: '//x/b' }] }, subscriberCountText: { simpleText: '9 subscribers' } } });
  const found = parseAccounts([channel('1', 'Les Pachas'), channel('2', 'Pacha'), channel('3', 'Other - Topic'), channel('4', 'Pacha - Topic')], 'pacha');
  console.assert(found.map((a) => a.id).join() === '4,2,3,1' && found[0].cover === 'https://x/b' && found[0].about === 'Albums · 9 subscribers', 'parseAccounts');
  const lockup = (contentType: string, badge: string) => ({
    lockupViewModel: {
      contentId: 'v', contentType: `LOCKUP_CONTENT_TYPE_${contentType}`,
      contentImage: { image: { sources: [{ url: 'c' }] }, overlays: [{ badges: [{ thumbnailBadgeViewModel: { text: badge } }] }] },
      metadata: { lockupMetadataViewModel: { title: { content: 'T' }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: 'Pacha - Topic' } }] }] } } } },
    },
  });
  const page = [lockup('ALBUM', '12 songs'), lockup('VIDEO', '4:49'), lockup('VIDEO', 'LIVE')];
  const songs = asTracks(parseVideos(page));
  console.assert(songs.length === 1 && songs[0].duration === 289 && songs[0].artist === 'Pacha' && songs[0].video?.id === 'v', 'parseVideos');
  console.assert(parseAlbumLockups(page).length === 1 && parseAlbumLockups(page)[0].cover === 'c', 'parseAlbumLockups');
}
