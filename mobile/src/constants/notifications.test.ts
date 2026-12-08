import { describe, expect, it, jest } from '@jest/globals';

/** The constants module as loaded on `os`: the limit is chosen once, when it loads. */
function limitOn(os: string): number {
  let limit = 0;
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({ Platform: { OS: os } }));
    ({ MAX_PENDING_NOTIFICATIONS: limit } =
      jest.requireActual<typeof import('./notifications')>('./notifications'));
  });
  return limit;
}

describe('MAX_PENDING_NOTIFICATIONS', () => {
  it('is 200 on Android and 60 on iOS', () => {
    expect(limitOn('android')).toBe(200);
    expect(limitOn('ios')).toBe(60);
  });

  it('falls back to the smaller limit on any other platform', () => {
    expect(limitOn('web')).toBe(60);
  });
});
