export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll an async job endpoint until it reaches a terminal state or the timeout
 * elapses. Returns { state, job, timedOut }. Never treats timeout as success.
 */
export async function pollJob(fetchJob, { intervalMs = 2000, timeoutMs = 90000 } = {}) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetchJob();
      const job = response?.job || response;
      last = job;
      const state = job?.state || job?.status;
      if (['completed', 'failed', 'unknown'].includes(state)) {
        return { state, job, timedOut: false };
      }
    } catch (error) {
      last = { state: 'failed', failedReason: error?.message || 'Unable to fetch job status' };
      return { state: 'failed', job: last, timedOut: false, error };
    }
    await sleep(intervalMs);
  }
  return { state: last?.state || 'timeout', job: last, timedOut: true };
}

export default pollJob;
