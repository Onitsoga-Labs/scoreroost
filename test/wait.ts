/**
 * Gives what goes on beside a call its time. In turns and not in one piece: on a busy machine each turn takes longer, so the work gets as many of them as on a fast one.
 * GitHub's machine for a private repo has two cores, and a wait by the clock was over there before the work was.
 */
export const turns = async (ms: number) => {
  for (let i = 0; i < ms / 5; i++) await new Promise((done) => setTimeout(done, 5));
};
/** Waits until something is so, and gives up after 20 seconds: then the test says what is missing. */
export const until = async (so: () => unknown) => {
  for (let i = 0; i < 4000 && !so(); i++) await turns(5);
};
/** A body whose last byte comes only after `before` is done: what happens between the gate and the handler of a call. `before` starts when somebody reads that far. */
export const heldBack = (body: object, before: () => Promise<unknown>) => {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  let sent = false;
  return new ReadableStream<Uint8Array>(
    {
      async pull(to) {
        if (!sent) return void ((sent = true), to.enqueue(bytes.subarray(0, -1)));
        await before();
        to.enqueue(bytes.subarray(-1));
        to.close();
      },
    },
    { highWaterMark: 0 },
  );
};
