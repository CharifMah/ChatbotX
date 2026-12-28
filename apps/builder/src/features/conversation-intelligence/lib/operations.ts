import {
  conversationIntelligenceService,
  intelligenceException,
} from "@chatbotx.io/business"
import type {
  IntelligenceAnalysisRequest,
  IntelligenceSettingsInput,
} from "@chatbotx.io/database/partials"
import { enqueueConversationIntelligence } from "@chatbotx.io/worker-config"
import { canManageTranslation } from "@/features/translation/lib/assert-can-manage"
import {
  conversationScopeForCaller,
  type MemberScopeContext,
} from "@/lib/public-api/member-scope"

export type IntelligenceCaller = MemberScopeContext & {
  oauthPrincipal?: { subject: string }
  apiToken?: { id: string }
  accountToken?: { id: string }

  member?: NonNullable<MemberScopeContext["member"]> & { role: string }
}
export const canManageIntelligence = (caller: IntelligenceCaller) =>
  !caller.member || canManageTranslation(caller.member)
export function assertManageIntelligence(caller: IntelligenceCaller) {
  if (!canManageIntelligence(caller)) {
    throw intelligenceException("forbidden", 403)
  }
}
export async function getIntelligenceSettings(caller: IntelligenceCaller) {
  const settings = await conversationIntelligenceService.getSettings(
    caller.workspace.id,
  )
  return {
    enabled: false,
    enabledAt: null,
    activationVersion: 0,
    version: 0,
    idleSeconds: 600,
    intents: [],
    orderedModels: [],
    reasoning: "low" as const,
    intentDefaultsVersion: 1,
    ...settings,
    canManage: canManageIntelligence(caller),
  }
}
export async function listModels(caller: IntelligenceCaller) {
  const { listIntelligenceModels } = await import(
    "@chatbotx.io/ai/conversation-intelligence"
  )
  return listIntelligenceModels(caller.workspace.id)
}
export async function updateIntelligenceSettings(
  caller: IntelligenceCaller,
  request: IntelligenceSettingsInput,
) {
  assertManageIntelligence(caller)
  let normalized = request
  if (request.enabled) {
    const { effectiveIntelligenceModels } = await import(
      "@chatbotx.io/ai/conversation-intelligence"
    )
    const effective = await effectiveIntelligenceModels(
      caller.workspace.id,
      request.orderedModels,
    )
    if (!effective.length) {
      throw intelligenceException("modelUnavailable")
    }
    const platform = effective.find(
      (model) => "kind" in model && model.kind === "aiPlatform",
    )
    if (platform) {
      normalized = {
        ...request,
        orderedModels: [
          platform,
          ...request.orderedModels.filter(
            (model) => !("kind" in model && model.kind === "aiPlatform"),
          ),
        ],
      }
    }
  }
  await conversationIntelligenceService.updateSettings(
    caller.workspace.id,
    normalized,
  )
  return getIntelligenceSettings(caller)
}
export async function disableIntelligence(
  caller: IntelligenceCaller,
  expectedVersion: number,
) {
  assertManageIntelligence(caller)
  await conversationIntelligenceService.disable(
    caller.workspace.id,
    expectedVersion,
  )
  return getIntelligenceSettings(caller)
}
export async function getIntelligence(caller: IntelligenceCaller, id: string) {
  const state = await conversationIntelligenceService.get({
    workspaceId: caller.workspace.id,
    conversationId: id,
    scope: await conversationScopeForCaller(caller),
  })
  return { ...state, canAnalyze: canManageIntelligence(caller) }
}
export async function requestIntelligence(
  caller: IntelligenceCaller,
  input: IntelligenceAnalysisRequest & { id: string },
) {
  assertManageIntelligence(caller)
  const { effectiveIntelligenceModels } = await import(
    "@chatbotx.io/ai/conversation-intelligence"
  )
  const settings = await conversationIntelligenceService.getSettings(
    caller.workspace.id,
  )
  if (
    !(
      await effectiveIntelligenceModels(
        caller.workspace.id,
        settings?.orderedModels ?? [],
      )
    ).length
  ) {
    throw intelligenceException("modelUnavailable")
  }
  const result = await conversationIntelligenceService.request({
    ...input,
    workspaceId: caller.workspace.id,
    conversationId: input.id,
    scope: await conversationScopeForCaller(caller),
    actor: manualActor(caller),
  })
  if (result.disposition === "queued") {
    try {
      await enqueueConversationIntelligence(result.job)
    } catch {
      throw intelligenceException("recoveryPending", 503)
    }
  }
  return result
}
export async function getEvidence(
  caller: IntelligenceCaller,
  input: { id: string; analysisId: string; referenceId: string },
) {
  return conversationIntelligenceService.evidence({
    ...input,
    workspaceId: caller.workspace.id,
    conversationId: input.id,
    scope: await conversationScopeForCaller(caller),
  })
}

function manualActor(caller: IntelligenceCaller) {
  if (caller.member) {
    return `member:${caller.member.userId}`
  }
  if (caller.oauthPrincipal) {
    return `member:${caller.oauthPrincipal.subject}`
  }
  if (caller.accountToken) {
    return `account:${caller.accountToken.id}`
  }
  return `token:${caller.apiToken?.id ?? ""}`
}
