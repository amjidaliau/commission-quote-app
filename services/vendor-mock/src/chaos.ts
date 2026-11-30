/**
 * Simulated network conditions for the mock vendor.
 *
 * Kept as a pure function of (config, random) so tests can force each outcome by injecting a
 * fixed random source, instead of retrying until the dice land the right way.
 */
export interface ChaosConfig {
  /** Probability (0 to 1) that a request fails with a 500 or 503. */
  failureRate: number;
  /** Probability (0 to 1) that a request hangs for `hangMs`, to exercise client timeouts. */
  timeoutRate: number;
  /** How long a hanging request waits before answering. */
  hangMs: number;
  /** Normal response latency is uniformly distributed in [minLatencyMs, maxLatencyMs]. */
  minLatencyMs: number;
  maxLatencyMs: number;
}

export type ChaosOutcome =
  | { kind: 'ok'; latencyMs: number }
  | { kind: 'error'; status: 500 | 503; latencyMs: number }
  | { kind: 'hang'; latencyMs: number };

export const NO_CHAOS: ChaosConfig = {
  failureRate: 0,
  timeoutRate: 0,
  hangMs: 0,
  minLatencyMs: 0,
  maxLatencyMs: 0,
};

export function decideChaos(config: ChaosConfig, random: () => number): ChaosOutcome {
  const latencyMs = Math.round(
    config.minLatencyMs + random() * Math.max(0, config.maxLatencyMs - config.minLatencyMs),
  );
  const roll = random();
  if (roll < config.timeoutRate) {
    return { kind: 'hang', latencyMs: config.hangMs };
  }
  if (roll < config.timeoutRate + config.failureRate) {
    return { kind: 'error', status: random() < 0.5 ? 500 : 503, latencyMs };
  }
  return { kind: 'ok', latencyMs };
}
