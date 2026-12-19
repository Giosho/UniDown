/** The phone can't reach a site (no connection, its address can't be looked up, or no answer in time). */
export class Offline extends Error {
  constructor(url: string) {
    super(`Could not reach ${new URL(url).hostname}. Check your internet connection and try again.`);
  }
}

export const getJson = (url: string, init?: RequestInit) => get(url, (r) => r.json(), init);
export const getText = (url: string): Promise<string> => get(url, (r) => r.text());

/** A site's answer. Tried again for a few seconds when the connection is gone, which phones have all the time,
 *  and given up after 20 s: the app's fetch has no time limit of its own and would wait forever. */
async function get(url: string, read: (r: Response) => Promise<any>, init?: RequestInit) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20_000);
  try {
    for (let wait = 500; ; wait *= 2) {
      let r: Response;
      try {
        // No cookies: Android keeps them for good, so YouTube would see the same visitor even after it refused that one.
        r = await fetch(url, { credentials: 'omit', ...init, signal: stop.signal });
        if (r.ok) return await read(r);
      } catch {
        if (stop.signal.aborted || wait > 2000) throw new Offline(url);
        await new Promise((done) => setTimeout(done, wait));
        continue;
      }
      throw new Error(`${new URL(url).hostname} answered ${r.status}.`);
    }
  } finally {
    clearTimeout(timer);
  }
}
