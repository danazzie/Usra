/**
 * Work that follows a reply, such as reading an upload. On the Mac the server keeps running, so it
 * goes on in the background and the app shows "Reading". On Vercel a function may stop as soon as
 * it has replied, so there the reply waits for the work (a reading takes seconds, well inside the
 * function's time limit).
 */
export async function afterReply(work: () => Promise<unknown>) {
  const run = work().catch((error) => console.error('background work failed:', error));
  if (process.env.VERCEL) await run;
}
