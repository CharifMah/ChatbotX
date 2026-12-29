import type {
  ChannelAudienceDay,
  ChannelAudienceSnapshot,
} from "@chatbotx.io/sdk"
import { DEFAULT_API_VERSION } from "../constants"
import { rescue } from "../exception"
import {
  getInstagramAccountNode,
  getInstagramGraphClient,
} from "../lib/http-client"
import type { InstagramAuthValue } from "../schema"

type InstagramAccountNode = {
  followers_count?: unknown
  follows_count?: unknown
  media_count?: unknown
}

type InstagramInsightValue = {
  end_time?: string
  value?: unknown
}

type InstagramInsightMetric = {
  name?: string
  total_value?: { value?: unknown }
  values?: InstagramInsightValue[]
}

type InstagramInsightResponse = {
  data?: InstagramInsightMetric[]
}

type MetricSeries = Map<string, number>

const readNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** `end_time` is an ISO timestamp (`2026-12-27T08:00:00+0000`); its day is the date prefix. */
const dayOf = (endTime: string | undefined): string | null => {
  if (!endTime) {
    return null
  }
  const day = endTime.slice(0, 10)
  return DAY_KEY_PATTERN.test(day) ? day : null
}

/**
 * One insights request. Returns `null` when the platform refused it (missing
 * permission, unknown metric, API unavailable): the caller decides how to
 * degrade, nothing here throws.
 */
const requestInsights = async (props: {
  auth: InstagramAuthValue
  endpoint: string
  metric: string
  extraParams?: Record<string, string>
  searchParams: Record<string, string>
}): Promise<InstagramInsightMetric[] | null> => {
  try {
    const response = await rescue(props.endpoint, () =>
      getInstagramGraphClient(props.auth).get<InstagramInsightResponse>(
        props.endpoint,
        {
          headers: {
            Authorization: `Bearer ${props.auth.tokens.accessToken}`,
          },
          searchParams: {
            metric: props.metric,
            period: "day",
            ...props.extraParams,
            ...props.searchParams,
          },
        },
      ),
    )
    return response.data ?? []
  } catch {
    return null
  }
}

/** Folds the `values` (or a lone `total_value`, dated `until`) of one metric into a day series. */
const seriesOf = (
  metric: InstagramInsightMetric | undefined,
  until: string,
): MetricSeries => {
  const series: MetricSeries = new Map()
  if (!metric) {
    return series
  }
  for (const point of metric.values ?? []) {
    const day = dayOf(point.end_time)
    const value = readNumber(point.value)
    if (day && value !== null) {
      series.set(day, value)
    }
  }
  if (series.size === 0) {
    const total = readNumber(metric.total_value?.value)
    if (total !== null) {
      series.set(until, total)
    }
  }
  return series
}

/**
 * Reads several daily metrics in one request; when the platform refuses the
 * batch (e.g. `400` on one invalid metric) each metric is retried alone so the
 * healthy ones still land. A metric that still fails is simply absent.
 */
const readMetrics = async (props: {
  auth: InstagramAuthValue
  endpoint: string
  metrics: string[]
  searchParams: Record<string, string>
  until: string
  extraParams?: Record<string, string>
}): Promise<Map<string, MetricSeries>> => {
  const result = new Map<string, MetricSeries>()
  const batch = await requestInsights({
    auth: props.auth,
    endpoint: props.endpoint,
    metric: props.metrics.join(","),
    extraParams: props.extraParams,
    searchParams: props.searchParams,
  })
  if (batch) {
    for (const metric of batch) {
      if (metric.name) {
        result.set(metric.name, seriesOf(metric, props.until))
      }
    }
  }
  const missing = props.metrics.filter((metric) => !result.has(metric))
  if (batch && missing.length === 0) {
    return result
  }
  for (const metric of missing) {
    const single = await requestInsights({
      auth: props.auth,
      endpoint: props.endpoint,
      metric,
      extraParams: props.extraParams,
      searchParams: props.searchParams,
    })
    const found = single?.find((entry) => entry.name === metric) ?? single?.[0]
    if (found) {
      result.set(metric, seriesOf(found, props.until))
    }
  }
  return result
}

const readAccount = async (props: {
  auth: InstagramAuthValue
  endpoint: string
}): Promise<{
  followersCount: number | null
  followsCount: number | null
  mediaCount: number | null
}> => {
  try {
    const node = await rescue(props.endpoint, () =>
      getInstagramGraphClient(props.auth).get<InstagramAccountNode>(
        props.endpoint,
        {
          headers: {
            Authorization: `Bearer ${props.auth.tokens.accessToken}`,
          },
          searchParams: {
            fields: "username,followers_count,follows_count,media_count",
          },
        },
      ),
    )
    return {
      followersCount: readNumber(node.followers_count),
      followsCount: readNumber(node.follows_count),
      mediaCount: readNumber(node.media_count),
    }
  } catch {
    return {
      followersCount: null,
      followsCount: null,
      mediaCount: null,
    }
  }
}

/**
 * Audience of the connected Instagram account: its profile counts and the
 * daily series of followers, new followers, reach and profile views over the
 * inclusive `since`–`until` range. Every metric is optional: a refusal leaves
 * that metric `null` (absent), never failing the whole snapshot.
 */
export const getAccountAudience = async (props: {
  auth: InstagramAuthValue
  since: string
  until: string
}): Promise<ChannelAudienceSnapshot> => {
  const { auth, since, until } = props
  const version = auth.metadata.version ?? DEFAULT_API_VERSION
  const accountNode = getInstagramAccountNode(auth)
  const accountEndpoint = `${version}/${accountNode}`
  const insightsEndpoint = `${accountEndpoint}/insights`
  const range = { since, until }

  const [account, followers, gains, reach] = await Promise.all([
    readAccount({ auth, endpoint: accountEndpoint }),
    readMetrics({
      auth,
      endpoint: insightsEndpoint,
      metrics: ["active_follower_count"],
      searchParams: range,
      extraParams: { metric_type: "time_series" },
      until,
    }),
    readMetrics({
      auth,
      endpoint: insightsEndpoint,
      metrics: ["follower_count"],
      searchParams: range,
      until,
    }),
    readMetrics({
      auth,
      endpoint: insightsEndpoint,
      metrics: ["reach", "profile_views"],
      searchParams: range,
      until,
    }),
  ])

  const totalFollowers = followers.get("active_follower_count") ?? new Map()
  const newFollowers = gains.get("follower_count") ?? new Map()
  const reachSeries = reach.get("reach") ?? new Map()
  const profileViews = reach.get("profile_views") ?? new Map()

  const days = new Set<string>([
    ...totalFollowers.keys(),
    ...newFollowers.keys(),
    ...reachSeries.keys(),
    ...profileViews.keys(),
  ])

  const daily: ChannelAudienceDay[] = [...days]
    .sort((a, b) => a.localeCompare(b))
    .map((day) => ({
      day,
      followersCount: totalFollowers.get(day) ?? null,
      followerGainCount: newFollowers.get(day) ?? null,
      reachCount: reachSeries.get(day) ?? null,
      profileViewCount: profileViews.get(day) ?? null,
      engagementCount: null,
      impressionCount: null,
    }))

  return {
    account: {
      followersCount: account.followersCount,
      fansCount: null,
      followsCount: account.followsCount,
      mediaCount: account.mediaCount,
    },
    daily,
  }
}
