import { ScheduleJobData } from "@chatbotx.io/worker-config"
import { everyMinuteAtOffset } from "./every-minute-offsets"

const SECONDS_PER_MINUTE = 60

/**
 * When each Conversions maintenance job runs and the lock it holds. Data only,
 * so registering the schedulers does not load the jobs; `handlers/conversions`
 * maps each `jobType` to what it runs.
 */
export const conversionSchedules = [
  {
    jobType: ScheduleJobData.conversionStatsRollup,
    pattern: "*/5 * * * *",
    lockName: "conversion-stats-rollup",
    lockTtlSeconds: 4 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.conversionHousekeeping,
    pattern: "20 4 * * *",
    lockName: "conversion-housekeeping",
    lockTtlSeconds: 2 * 60 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.conversionHistoryBackfill,
    pattern: "*/10 * * * *",
    lockName: "conversion-history-backfill",
    lockTtlSeconds: 9 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsConversionPendingRedrive,
    pattern: everyMinuteAtOffset(ScheduleJobData.adsConversionPendingRedrive),
    lockName: "ads-conversion-pending-redrive",
    lockTtlSeconds: 50,
  },
  {
    jobType: ScheduleJobData.adsAttributionFactRetention,
    pattern: "50 4 * * *",
    lockName: "ads-attribution-fact-retention",
    lockTtlSeconds: 50 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsSyncScan,
    pattern: everyMinuteAtOffset(ScheduleJobData.adsSyncScan),
    lockName: "ads-sync-scan",
    lockTtlSeconds: 50,
  },
  {
    jobType: ScheduleJobData.adsSyncMaintenance,
    // Hourly: it drains its backlog within a 20 minute budget and leaves the rest to the next run.
    pattern: "40 * * * *",
    lockName: "ads-sync-maintenance",
    lockTtlSeconds: 40 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsLeadBackfill,
    // Every 5 minutes: a run works for at most 4 and continues from the stored cursor; once
    // every row has its workspace a run is one cheap read.
    pattern: "*/5 * * * *",
    lockName: "ads-lead-backfill",
    lockTtlSeconds: 5 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsLeadRolloutController,
    pattern: everyMinuteAtOffset(ScheduleJobData.adsLeadRolloutController),
    lockName: "ads-lead-rollout-controller",
    lockTtlSeconds: 50,
  },
  {
    jobType: ScheduleJobData.adsLeadReceiptScan,
    pattern: everyMinuteAtOffset(ScheduleJobData.adsLeadReceiptScan),
    lockName: "ads-lead-receipt-scan",
    lockTtlSeconds: 50,
  },
  {
    jobType: ScheduleJobData.adsLeadSignalSweep,
    pattern: everyMinuteAtOffset(ScheduleJobData.adsLeadSignalSweep),
    lockName: "ads-lead-signal-sweep",
    lockTtlSeconds: 50,
  },
  {
    jobType: ScheduleJobData.adsLeadIdentityBackfill,
    // A run works for at most 4 minutes; once every identity exists a run is one cheap read.
    pattern: "2-59/5 * * * *",
    lockName: "ads-lead-identity-backfill",
    lockTtlSeconds: 5 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsLeadErasureReconcile,
    pattern: "7-59/10 * * * *",
    lockName: "ads-lead-erasure-reconcile",
    lockTtlSeconds: 5 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsLeadExport,
    pattern: everyMinuteAtOffset(ScheduleJobData.adsLeadExport),
    lockName: "ads-lead-export",
    lockTtlSeconds: 5 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsLeadRecovery,
    // A run works for at most 4 minutes and resumes from the stored coverage watermarks.
    pattern: "4-59/15 * * * *",
    lockName: "ads-lead-recovery",
    lockTtlSeconds: 5 * SECONDS_PER_MINUTE,
  },
  {
    jobType: ScheduleJobData.adsLeadRetention,
    pattern: "9-59/10 * * * *",
    lockName: "ads-lead-retention",
    lockTtlSeconds: 5 * SECONDS_PER_MINUTE,
  },
] as const

export type ConversionScheduleJobType =
  (typeof conversionSchedules)[number]["jobType"]
