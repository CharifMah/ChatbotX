import { z } from "zod"
import {
  possibleErrorsOnListingResource,
  possibleErrorsOnMutatingResource,
} from "@/lib/orpc/orpc-error-helper"
import { workspaceTokenAuthAPIForScope } from "@/orpc"
import {
  disableIntelligence,
  getEvidence,
  getIntelligence,
  getIntelligenceSettings,
  listModels,
  requestIntelligence,
  updateIntelligenceSettings,
} from "../lib/operations"
import {
  analyzeRequest,
  conversationRequest,
  disableRequest,
  evidenceRequest,
  settingsRequest,
} from "../schema/action"
import {
  analysisRequestResource,
  evidenceResource,
  intelligenceResource,
  modelCatalogResource,
  settingsResource,
} from "../schema/resource"

export const intelligenceErrors = {
  ...possibleErrorsOnListingResource,
  notFound: { status: 404, message: "Resource not found" },
  conversationIntelligenceForbidden: {
    status: 403,
    data: z.object({ reason: z.string() }),
  },
  conversationIntelligenceConflict: {
    status: 409,
    data: z.object({ reason: z.string() }),
  },
  conversationIntelligenceUnavailable: {
    status: 503,
    data: z.object({ reason: z.string() }),
  },
  conversationIntelligence: {
    status: 422,
    data: z.object({ reason: z.string() }),
    message:
      "Request refused; data.reason identifies disabled, conflict, forbidden, unavailable model/source, quota or recovery state.",
  },
}
const settingsRead = workspaceTokenAuthAPIForScope(["settings", "inbox"])
const settingsWrite = workspaceTokenAuthAPIForScope("settings")
const inbox = workspaceTokenAuthAPIForScope("inbox")
const tags = ["Conversation Intelligence"]

export const conversationIntelligencePublicRouter = {
  getSettings: settingsRead
    .route({
      method: "GET",
      path: "/v1/conversation-intelligence/settings",
      summary: "Get conversation intelligence settings",
      description:
        "Read activation, idle delay, intent examples and ordered models. Use version as expectedVersion when saving. No model calls.",
      tags,
    })
    .output(settingsResource)
    .errors(intelligenceErrors)
    .handler(({ context }) => getIntelligenceSettings(context)),
  listModels: settingsRead
    .route({
      method: "GET",
      path: "/v1/conversation-intelligence/models",
      summary: "List available conversation analysis models",
      description:
        "Returns the workspace's connected providers and per-connection compatible models without credentials. No paid calls. AI Platform has first priority when available.",
      tags,
    })
    .output(modelCatalogResource)
    .errors(intelligenceErrors)
    .handler(({ context }) => listModels(context)),
  updateSettings: settingsWrite
    .route({
      method: "PATCH",
      path: "/v1/conversation-intelligence/settings/update",
      summary: "Update conversation intelligence settings",
      description:
        "Use expectedVersion from getSettings. Enabling only processes eligible live messages accepted after activation, never historical backfill. Analysis may consume AI Platform credits or the selected provider's own quota.",
      tags,
    })
    .input(settingsRequest)
    .output(settingsResource)
    .errors({ ...possibleErrorsOnMutatingResource, ...intelligenceErrors })
    .handler(({ context, input }) =>
      updateIntelligenceSettings(context, input),
    ),
  disable: settingsWrite
    .route({
      method: "POST",
      path: "/v1/conversation-intelligence/disable",
      summary: "Disable conversation intelligence",
      description:
        "Fences all pending work. Allowed after trial expiry; requires settings/full token or workspace admin. Only expectedVersion is accepted.",
      tags,
    })
    .input(disableRequest)
    .output(settingsResource)
    .errors({ ...possibleErrorsOnMutatingResource, ...intelligenceErrors })
    .handler(({ context, input }) =>
      disableIntelligence(context, input.expectedVersion),
    ),
  get: inbox
    .route({
      method: "GET",
      path: "/v1/conversations/{id}/intelligence",
      summary: "Get conversation analysis and manual preview",
      description:
        "Returns latest source-validated summary, coverage and current revision/due state. Use its episode and revision fields for analyze. Never creates a job or charges AI.",
      tags,
    })
    .input(conversationRequest)
    .output(intelligenceResource)
    .errors(intelligenceErrors)
    .handler(({ context, input }) => getIntelligence(context, input.id)),
  analyze: inbox
    .route({
      method: "POST",
      path: "/v1/conversations/{id}/intelligence/analyze",
      summary: "Create conversation analysis request",
      description:
        "Confirm the scope from get before calling. Bypasses idle only, shares auto-analysis budget and lease. Duplicate input returns reused/running/queued without another model call. Never backfills old messages or sends to a customer.",
      tags,
    })
    .input(analyzeRequest)
    .output(analysisRequestResource)
    .errors({ ...possibleErrorsOnMutatingResource, ...intelligenceErrors })
    .handler(({ context, input }) => requestIntelligence(context, input)),
  getEvidence: inbox
    .route({
      method: "GET",
      path: "/v1/conversations/{id}/intelligence/evidence/{referenceId}",
      summary: "Get analysis source message",
      description:
        "Source must still exist unchanged and be readable in this workspace and conversation. Use analysisId and refs from get.",
      tags,
    })
    .input(evidenceRequest)
    .output(evidenceResource)
    .errors(intelligenceErrors)
    .handler(({ context, input }) => getEvidence(context, input)),
}
