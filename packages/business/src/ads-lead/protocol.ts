/** The protocol this build speaks: 1 = compatibility release, 2 = the receipt engine, 3 = the features release. */
export const ADS_LEAD_PROTOCOL = 3

/** What switching receipts on requires of a process: the receipt engine, not this build's own protocol. */
export const ADS_LEAD_PROCESSING_FLOOR_AT_ENABLE = 2

/**
 * What the first export, retention redaction or conversation lead requires of every process
 * that processes receipts or erases (the features release): older processes then refuse.
 */
export const ADS_LEAD_FEATURES_FLOOR = 3

/**
 * Whether a webhook delivery reaches a durable receipt before the vendor is answered (the
 * receipt boundary of the ingress, `ads-lead/ingress.ts`). The rollout controller refuses to
 * turn receipts on while this is false. Receipts stay off until the controller flips them.
 */
export const ADS_LEAD_INGRESS_READY = true

export const ADS_LEAD_HEARTBEAT_INTERVAL_MS = 30_000
