import { DestroyRef, EnvironmentInjector, createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PollTimer } from './poll';

describe('PollTimer', () => {
  let injector: EnvironmentInjector;
  let poll: PollTimer;

  beforeEach(() => {
    vi.useFakeTimers();
    injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    poll = runInInjectionContext(injector, () => new PollTimer());
  });

  afterEach(() => vi.useRealTimers());

  it('runs the latest scheduled callback only', () => {
    const first = vi.fn();
    const second = vi.fn();
    poll.schedule(first, 1000);
    poll.schedule(second, 1000);
    vi.advanceTimersByTime(1000);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it('never re-arms once its owner is destroyed', () => {
    const callback = vi.fn();
    poll.schedule(callback, 1000);
    injector.destroy();
    // A request still in flight tries to schedule the next round.
    poll.schedule(callback, 1000);
    vi.advanceTimersByTime(5000);

    expect(poll.active).toBe(false);
    expect(callback).not.toHaveBeenCalled();
  });

  it('wait() resolves true after the delay and false when destroyed meanwhile', async () => {
    const done = poll.wait(2000);
    vi.advanceTimersByTime(2000);
    expect(await done).toBe(true);

    const interrupted = poll.wait(2000);
    injector.destroy();
    expect(await interrupted).toBe(false);
    expect(await poll.wait(2000)).toBe(false);
  });

  it('accepts an explicit DestroyRef', () => {
    const other = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
    const timer = new PollTimer(other.get(DestroyRef));
    other.destroy();
    expect(timer.active).toBe(false);
  });
});
