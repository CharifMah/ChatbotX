/** The protocol this build speaks: 1 = compatibility release, 2 = the receipt engine. */
export const ADS_LEAD_PROTOCOL = 2

/**
 * Whether a webhook delivery reaches a durable receipt before the vendor is answered (the
 * receipt boundary of the ingress, `ads-lead/ingress.ts`). The rollout controller refuses to
 * turn receipts on while this is false. Receipts stay off until the controller flips them.
 */
export const ADS_LEAD_INGRESS_READY = true

export const ADS_LEAD_HEARTBEAT_INTERVAL_MS = 30_000
