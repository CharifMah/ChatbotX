import {
  type IntelligenceSource,
  intelligenceAcceptance,
} from "@chatbotx.io/database/partials"
import type { MessageModel } from "@chatbotx.io/database/types"
import { hashSourceText } from "../translation/source-hash"

export const CI_MAX_MESSAGES = 100
export const CI_MAX_CHARACTERS = 48_000
export const CI_MAX_ATTEMPTS = 3
export const CI_EPISODE_GAP_MS = 86_400_000
export const CI_LEASE_MS = 150_000

export function eligibleMessage(message: MessageModel): boolean {
  return (
    message.type === "message" &&
    !message.deletedAt &&
    !message.sendError &&
    (message.messageType === "incoming" ||
      message.messageType === "outgoing") &&
    (message.senderType === "contact" ||
      message.senderType === "user" ||
      message.senderType === "bot") &&
    !!message.text?.trim()
  )
}

export function acceptanceOf(
  message: MessageModel,
  enabledAt: Date,
  now = new Date(),
) {
  const parsed = intelligenceAcceptance.safeParse(
    message.contentAttributes?._conversationIntelligence,
  )
  if (!parsed.success || parsed.data.origin !== "live") {
    return null
  }
  const accepted = new Date(parsed.data.acceptedAt)
  const sent = parsed.data.sourceSentAt
    ? new Date(parsed.data.sourceSentAt)
    : null
  if (
    accepted < enabledAt ||
    accepted.getTime() > now.getTime() + 60_000 ||
    (sent && (sent < enabledAt || sent.getTime() > now.getTime() + 300_000))
  ) {
    return null
  }
  return parsed.data
}

export async function sourceOf(
  message: MessageModel,
  acceptedAt: string,
): Promise<IntelligenceSource> {
  return {
    id: message.id,
    createdAt: message.createdAt.toISOString(),
    acceptedAt,
    hash: await hashSourceText(
      JSON.stringify([
        message.text,
        message.senderType,
        message.messageType,
        message.deletedAt,
      ]),
    ),
  }
}

/** Always rebuild from original sources; a generated summary is never evidence. */
export function boundedContext<
  T extends { text: string; source: IntelligenceSource },
>(messages: T[]) {
  const selected: T[] = []
  let characters = 0
  for (const message of [...messages].reverse()) {
    if (
      characters + message.text.length > CI_MAX_CHARACTERS ||
      selected.length >= CI_MAX_MESSAGES
    ) {
      break
    }
    characters += message.text.length
    selected.unshift(message)
  }
  return selected
}

export function normalizeIntents(intents: string[]) {
  const seen = new Set<string>()
  return intents
    .map((value) => value.trim())
    .filter((value) => {
      const key = value.normalize("NFC").toLocaleLowerCase("en")
      if (!value || seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })
}

export const CI_DEFAULT_INTENTS = [
  "service inquiry",
  "product inquiry",
  "pricing inquiry",
  "availability inquiry",
  "appointment booking",
  "order placement",
  "support request",
  "complaint",
  "billing inquiry",
  "payment inquiry",
  "cancellation",
  "refund request",
  "rescheduling",
  "account update",
  "status tracking",
  "general information",
  "sales opportunity",
  "feedback",
  "other",
  "unclear",
] as const
