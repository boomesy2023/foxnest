/**
 * Central capability gate for paid ("Pro") features.
 *
 * Foxnest currently has no billing system, so every capability is open to
 * everyone. When a paid tier is introduced, this is the single place to wire
 * an entitlement check — feature code calls `hasProAccess()` without caring
 * how access is granted.
 */
export type ProCapability = "immersive-reading";

const DEFAULT_ACCESS: Record<ProCapability, boolean> = {
  "immersive-reading": true,
};

/** Whether the current user may use a given Pro capability. Currently always true. */
export function hasProAccess(_capability: ProCapability): boolean {
  return DEFAULT_ACCESS[_capability];
}
