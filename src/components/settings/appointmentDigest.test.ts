import { describe, it, expect } from 'vitest';
import { digestPeriod, inWindow, validRecipients, canRetry, duration, shouldProcessDigest } from '../../../supabase/functions/send-digest-emails/digest';
describe('appointment digest rules', () => {
  it('force never overrides opt-in', () => {
    expect(shouldProcessDigest('test', false, ['leighecuyer@gmail.com'], 'weekly', new Date('2026-12-02T07:00Z'), true)).toBe(false);
    expect(shouldProcessDigest('test', true, ['leighecuyer@gmail.com'], 'weekly', new Date('2026-12-02T07:00Z'), true)).toBe(true);
  });
  it('processes any enabled business, including Guild Hair, when forced', () => {
    expect(shouldProcessDigest('4a23b258-756c-4ea2-b2d8-74cee963ee06', true, ['leighecuyer@gmail.com'], 'weekly', new Date('2026-12-07T07:00Z'), true)).toBe(true);
    expect(shouldProcessDigest('4a23b258-756c-4ea2-b2d8-74cee963ee06', false, ['leighecuyer@gmail.com'], 'weekly', new Date('2026-12-07T07:00Z'), true)).toBe(false);
  });
  it('requires recipients and accepts at most five', () => {
    const check = (recipients: string[]) => shouldProcessDigest('test', true, recipients, 'nightly', new Date('2026-12-02T21:00Z'));
    expect(check([])).toBe(false);
    expect(check(Array.from({length: 5}, (_, i) => `test${i}@example.com`))).toBe(true);
    expect(check(Array.from({length: 6}, (_, i) => `test${i}@example.com`))).toBe(false);
  });
  it('weekly catch-up is London Monday 07:00 through 08:59 only', () => {
    expect(inWindow('weekly', new Date('2026-12-07T07:00Z'))).toBe(true);
    expect(inWindow('weekly', new Date('2026-12-07T08:59Z'))).toBe(true);
    expect(inWindow('weekly', new Date('2026-12-07T09:00Z'))).toBe(false);
    expect(inWindow('weekly', new Date('2026-12-08T07:00Z'))).toBe(false);
    expect(inWindow('weekly', new Date('2026-07-06T06:00Z'))).toBe(true);
  });
  it('nightly catch-up is London 21:00 through 22:59 only', () => {
    expect(inWindow('nightly', new Date('2026-12-02T21:00Z'))).toBe(true);
    expect(inWindow('nightly', new Date('2026-12-02T22:59Z'))).toBe(true);
    expect(inWindow('nightly', new Date('2026-12-02T23:00Z'))).toBe(false);
    expect(inWindow('nightly', new Date('2026-07-02T20:00Z'))).toBe(true);
  });
  it('nightly covers tomorrow, excluding the following midnight', () => {
    expect(digestPeriod('nightly', new Date('2026-12-02T21:00Z'))).toMatchObject({ period_key: '2026-12-03', from: '2026-12-03T00:00:00.000Z', to: '2026-12-04T00:00:00.000Z' });
  });
  it('weekly uses Monday through Sunday, including the 25-hour GMT transition day', () => {
    const period = digestPeriod('weekly', new Date('2026-10-19T06:00Z'));
    expect(period.from).toBe('2026-10-18T23:00:00.000Z');
    expect(period.to).toBe('2026-10-26T00:00:00.000Z');
    expect(period.days).toHaveLength(7);
  });
  it('nightly includes the full 23-hour BST transition day', () => {
    const period = digestPeriod('nightly', new Date('2026-03-28T21:00Z'));
    expect(period.from).toBe('2026-03-29T00:00:00.000Z');
    expect(period.to).toBe('2026-03-29T23:00:00.000Z');
  });
  it('keeps every valid address and drops invalid ones', () => {
    expect(validRecipients(['craigandhelen@guildhair.co.uk','LEIGHecuyer@gmail.com', 'bad', 'leighecuyer@gmail.com'])).toEqual(['craigandhelen@guildhair.co.uk', 'leighecuyer@gmail.com']);
  });
  it('allows failed attempts only up to three and never retries a sent/sending row', () => {
    expect(canRetry('failed', 1)).toBe(true); expect(canRetry('failed', 2)).toBe(true); expect(canRetry('failed', 3)).toBe(false);
    expect(canRetry('sent', 1)).toBe(false); expect(canRetry('sending', 1)).toBe(false);
  });
  it('shows appointment lengths in minutes or hours and minutes', () => {
    expect(duration('2026-12-03T09:00Z','2026-12-03T09:45Z')).toBe('45 min');
    expect(duration('2026-12-03T09:00Z','2026-12-03T10:15Z')).toBe('1h 15m');
  });
});
