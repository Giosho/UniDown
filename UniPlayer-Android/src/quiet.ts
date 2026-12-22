// When an update may close the app (update.tsx): not while something downloads, and not when the app itself opened
// another window (a file picker, the share menu, the browser) that you will come back from.
let jobs = 0;
let outUntil = 0;

/** Call when a download starts; call what it returns when it ends. */
export function working(): () => void {
  jobs++;
  let over = false;
  return () => {
    if (!over) jobs--;
    over = true;
  };
}

/** Call right before opening another app's window. */
export function stepOut() {
  outUntil = Date.now() + 5000; // the app is in the background well within this
}

export const mayClose = () => jobs === 0 && Date.now() > outUntil;

if (__DEV__) {
  const [a, b] = [working(), working()];
  a();
  a();
  console.assert(!mayClose(), 'quiet: one download still runs');
  b();
  console.assert(mayClose(), 'quiet: all done');
}
