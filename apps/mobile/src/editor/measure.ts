/**
 * Spike measurement bookkeeping (#130): samples keystroke-path
 * latencies (change-handler entry → next animation frame, the
 * closest JS-side proxy for keystroke-to-glyph without a camera)
 * and scroll/open timings, then summarises them for the on-screen
 * stats bar and the logcat lines the ADR quotes.
 */

export interface SampleSummary {
  count: number;
  /** Mean of all samples, 1 decimal. 0 when there are none. */
  avgMs: number;
  maxMs: number;
  lastMs: number;
}

export function summarize(samples: readonly number[]): SampleSummary {
  if (samples.length === 0) return { count: 0, avgMs: 0, maxMs: 0, lastMs: 0 };
  const total = samples.reduce((sum, value) => sum + value, 0);
  return {
    count: samples.length,
    avgMs: Math.round((total / samples.length) * 10) / 10,
    maxMs: Math.max(...samples),
    lastMs: samples[samples.length - 1] ?? 0,
  };
}

export function formatSummary(label: string, samples: readonly number[]): string {
  const s = summarize(samples);
  if (s.count === 0) return `${label}: no samples yet`;
  return `${label}: n=${s.count} avg=${s.avgMs}ms max=${s.maxMs}ms last=${s.lastMs}ms`;
}

/**
 * Frame-counted 60 fps budget: a handler-to-frame delta above one
 * frame (16.7ms) means the JS thread missed at least one vsync
 * while processing the keystroke. Counts those misses so the spike
 * screen can show jank, not just averages.
 */
export const FRAME_BUDGET_MS = 16.7;

export function overBudgetCount(samples: readonly number[], budgetMs = FRAME_BUDGET_MS): number {
  return samples.filter((value) => value > budgetMs).length;
}
