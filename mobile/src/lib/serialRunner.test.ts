import { describe, expect, it } from '@jest/globals';

import { createSerialRunner } from './serialRunner';

/** A job whose runs finish only when the test releases them. */
function gatedJob() {
  const releases: (() => void)[] = [];
  let runs = 0;
  const job = () =>
    new Promise<void>((resolve) => {
      runs += 1;
      releases.push(resolve);
    });
  const releaseNext = async () => {
    // Let the runner reach its next `await job()` before releasing.
    await Promise.resolve();
    releases.shift()?.();
    await Promise.resolve();
  };
  return { job, releaseNext, runs: () => runs };
}

describe('createSerialRunner', () => {
  it('runs once when idle', async () => {
    let runs = 0;
    const runner = createSerialRunner(async () => {
      runs += 1;
    });

    await runner.run();

    expect(runs).toBe(1);
  });

  it('coalesces every request made during a run into one follow-up run', async () => {
    const gated = gatedJob();
    const runner = createSerialRunner(gated.job);

    const first = runner.run();
    const requests = [runner.run(), runner.run(), runner.run()];
    await gated.releaseNext();
    await gated.releaseNext();
    await Promise.all([first, ...requests]);

    expect(gated.runs()).toBe(2);
  });

  it('starts no follow-up run, and ignores new requests, once disposed', async () => {
    const gated = gatedJob();
    const runner = createSerialRunner(gated.job);

    const first = runner.run();
    void runner.run();
    runner.dispose();
    await gated.releaseNext();
    await first;
    await runner.run();

    expect(gated.runs()).toBe(1);
    expect(runner.isDisposed).toBe(true);
  });

  it('settles with the run in flight, and immediately when idle', async () => {
    const gated = gatedJob();
    const runner = createSerialRunner(gated.job);
    let settled = false;

    void runner.run();
    const waiting = runner.settled().then(() => {
      settled = true;
    });
    await Promise.resolve();
    const beforeRelease = settled;
    await gated.releaseNext();
    await waiting;

    expect(beforeRelease).toBe(false);
    expect(settled).toBe(true);
    await expect(runner.settled()).resolves.toBeUndefined();
  });

  it('can run again after a run finished', async () => {
    let runs = 0;
    const runner = createSerialRunner(async () => {
      runs += 1;
    });

    await runner.run();
    await runner.run();

    expect(runs).toBe(2);
  });
});
