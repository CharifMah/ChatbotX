import type {
  ChannelAudienceDay,
  ChannelAudienceSnapshot,
} from "@chatbotx.io/sdk"
import { DEFAULT_API_VERSION } from "../constants"
import { rescue } from "../exception"
import { facebookGraphClient } from "../lib/http-client"
import type { MessengerAuthValue } from "../schema"

type PageAudienceNode = {
  fan_count?: unknown
  followers_count?: unknown
}

type PageInsightValue = {
  end_time?: string
  value?: unknown
}

type PageInsightMetric = {
  name?: string
  total_value?: { value?: unknown }
  values?: PageInsightValue[]
}

type PageInsightResponse = {
  data?: PageInsightMetric[]
}

type MetricSeries = Map<string, number>

const readNumber = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value
  }
  // Some Page metrics wrap their count (`{ value: 12 }`).
  if (
    typeof value === "object" &&
    value !== null &&
    "value" in value &&
    typeof (value as { value?: unknown }).value === "number"
  ) {
    const inner = (value as { value: number }).value
    return Number.isFinite(inner) ? inner : null
  }
  return null
}

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** `end_time` is an ISO timestamp (`2026-12-27T08:00:00+0000`); its day is the date prefix. */
const dayOf = (endTime: string | undefined): string | null => {
  if (!endTime) {
    return null
  }
  const day = endTime.slice(0, 10)
  return DAY_KEY_PATTERN.test(day) ? day : null
}

const seriesOf = (
  metric: PageInsightMetric | undefined,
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
 * One Page insights request. Returns `null` when the platform refused it
 * (missing permission, Page under 100 likes, API unavailable) so the caller can
 * keep the other metrics: nothing here throws.
 */
const requestInsights = async (props: {
  auth: MessengerAuthValue
  endpoint: string
  metric: string
  searchParams: Record<string, string>
}): Promise<PageInsightMetric[] | null> => {
  try {
    const response = await rescue(props.endpoint, () =>
      facebookGraphClient.get<PageInsightResponse>(props.endpoint, {
        headers: { Authorization: `Bearer ${props.auth.tokens.accessToken}` },
        searchParams: {
          metric: props.metric,
          period: "day",
          ...props.searchParams,
        },
      }),
    )
    return response.data ?? []
  } catch {
    return null
  }
}

/**
 * Reads several daily metrics in one request; when the platform refuses the
 * batch (one invalid metric fails the whole call) each metric is retried alone
 * so the healthy ones still land. A metric that still fails is simply absent.
 */
const readMetrics = async (props: {
  auth: MessengerAuthValue
  endpoint: string
  metrics: string[]
  searchParams: Record<string, string>
  until: string
}): Promise<Map<string, MetricSeries>> => {
  const result = new Map<string, MetricSeries>()
  const batch = await requestInsights({
    auth: props.auth,
    endpoint: props.endpoint,
    metric: props.metrics.join(","),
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
      searchParams: props.searchParams,
    })
    const found = single?.find((entry) => entry.name === metric) ?? single?.[0]
    if (found) {
      result.set(metric, seriesOf(found, props.until))
    }
  }
  return result
}

const readPage = async (props: {
  auth: MessengerAuthValue
  endpoint: string
}): Promise<{ fansCount: number | null; followersCount: number | null }> => {
  try {
    const node = await rescue(props.endpoint, () =>
      facebookGraphClient.get<PageAudienceNode>(props.endpoint, {
        headers: { Authorization: `Bearer ${props.auth.tokens.accessToken}` },
        searchParams: { fields: "name,followers_count,fan_count" },
      }),
    )
    return {
      fansCount: readNumber(node.fan_count),
      followersCount: readNumber(node.followers_count),
    }
  } catch {
    return { fansCount: null, followersCount: null }
  }
}

/**
 * Audience of the connected Facebook Page: its follower/fan counts and the
 * daily series of engagement, page views, impressions and reach over the
 * inclusive `since`–`until` range. Every metric is optional: a refusal (a Page
 * under 100 likes has no insights, a missing permission) leaves that metric
 * `null`, never failing the whole snapshot.
 */
export const getPageAudience = async (props: {
  auth: MessengerAuthValue
  since: string
  until: string
}): Promise<ChannelAudienceSnapshot> => {
  const { auth, since, until } = props
  const version = auth.metadata.version ?? DEFAULT_API_VERSION
  const pageEndpoint = `${version}/${auth.metadata.pageId}`
  const insightsEndpoint = `${pageEndpoint}/insights`
  const range = { since, until }

  const [page, engagement, impressions, reach] = await Promise.all([
    readPage({ auth, endpoint: pageEndpoint }),
    readMetrics({
      auth,
      endpoint: insightsEndpoint,
      metrics: ["page_post_engagements", "page_views_total"],
      searchParams: range,
      until,
    }),
    readMetrics({
      auth,
      endpoint: insightsEndpoint,
      metrics: ["page_media_view"],
      searchParams: range,
      until,
    }),
    readMetrics({
      auth,
      endpoint: insightsEndpoint,
      metrics: ["page_total_media_view_unique"],
      searchParams: range,
      until,
    }),
  ])

  const engagements = engagement.get("page_post_engagements") ?? new Map()
  const pageViews = engagement.get("page_views_total") ?? new Map()
  const mediaViews = impressions.get("page_media_view") ?? new Map()
  const uniqueViews = reach.get("page_total_media_view_unique") ?? new Map()

  const days = new Set<string>([
    ...engagements.keys(),
    ...pageViews.keys(),
    ...mediaViews.keys(),
    ...uniqueViews.keys(),
  ])

  const daily: ChannelAudienceDay[] = [...days]
    .sort((a, b) => a.localeCompare(b))
    .map((day) => ({
      day,
      followersCount: null,
      followerGainCount: null,
      reachCount: uniqueViews.get(day) ?? null,
      profileViewCount: pageViews.get(day) ?? null,
      engagementCount: engagements.get(day) ?? null,
      impressionCount: mediaViews.get(day) ?? null,
    }))

  return {
    account: {
      followersCount: page.followersCount,
      fansCount: page.fansCount,
      followsCount: null,
      mediaCount: null,
    },
    daily,
  }
}
