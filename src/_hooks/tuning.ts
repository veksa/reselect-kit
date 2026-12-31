/** What the engine spends on being sure, and when it starts to track. Tests set their own. */
export const tuning = {
  /**
   * How many subscribers the watchdog checks per dispatch, among those the
   * dispatch did not wake. Each check runs the subscriber's selector on the raw
   * state and compares, so it costs a selector read.
   */
  watchdogSample: process.env.NODE_ENV !== 'production' ? 4 : 1,
  /** Whether new subscribers are tracked from their first read instead of once the main thread is idle. */
  eager: false,
};
