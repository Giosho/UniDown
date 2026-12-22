import { File, Paths } from 'expo-file-system';

import type { Album, Artist } from '@/discography';

/** Albums that are another band's with the same name, by artist. No catalog keeps such bands apart, so you say which. */
export type NotTheirs = Record<string, Album['id'][]>;

// Known ones. What you choose for an artist yourself goes before this.
const KNOWN: NotTheirs = {
  710097496: [710096878, 6773990260], // Dead Eternity: Fairview and Dead by Dawn
};

const store = () => new File(Paths.document, 'not-theirs.json');

export function loadNotTheirs(): NotTheirs {
  try {
    const f = store();
    return f.exists ? { ...KNOWN, ...JSON.parse(f.textSync()) } : KNOWN;
  } catch {
    return KNOWN; // a broken file shouldn't stop the app; the next save rewrites it
  }
}

/** Takes an album out of the artist's, or puts it back. */
export function flipTheirs(all: NotTheirs, artist: Artist, album: Album): NotTheirs {
  const out = all[artist.id] ?? [];
  const next = { ...all, [artist.id]: out.includes(album.id) ? out.filter((id) => id !== album.id) : [...out, album.id] };
  const f = store();
  if (!f.exists) f.create();
  f.write(JSON.stringify(next));
  return next;
}
