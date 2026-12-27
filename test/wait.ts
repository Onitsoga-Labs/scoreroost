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
