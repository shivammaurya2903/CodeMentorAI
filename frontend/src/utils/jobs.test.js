import { describe, expect, test, vi } from 'vitest';
import { pollJob } from './jobs';

describe('pollJob', () => {
  test('resolves when job reaches a terminal state', async () => {
    const fetchJob = vi.fn()
      .mockResolvedValueOnce({ job: { state: 'active' } })
      .mockResolvedValueOnce({ job: { state: 'completed', returnvalue: { ok: true } } });
    const result = await pollJob(fetchJob, { intervalMs: 1, timeoutMs: 1000 });
    expect(result.state).toBe('completed');
    expect(result.timedOut).toBe(false);
    expect(fetchJob).toHaveBeenCalledTimes(2);
  });

  test('reports timeout instead of claiming success', async () => {
    const fetchJob = vi.fn().mockResolvedValue({ job: { state: 'active' } });
    const result = await pollJob(fetchJob, { intervalMs: 2, timeoutMs: 12 });
    expect(result.timedOut).toBe(true);
    expect(result.state).not.toBe('completed');
  });

  test('reports failed when polling request throws', async () => {
    const fetchJob = vi.fn().mockRejectedValue(new Error('network down'));
    const result = await pollJob(fetchJob, { intervalMs: 1, timeoutMs: 100 });
    expect(result.state).toBe('failed');
    expect(result.error).toBeTruthy();
  });
});
