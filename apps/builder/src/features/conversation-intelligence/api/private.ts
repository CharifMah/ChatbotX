import { zodBigintAsString } from "@chatbotx.io/utils"
import { z } from "zod"
import { possibleErrorsOnMutatingResource } from "@/lib/orpc/orpc-error-helper"
import { workspaceAuthorizedMidddleware } from "@/middlewares/auth"
import { authorizedAPI } from "@/orpc"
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
import { intelligenceErrors } from "./public"

const workspace = z.object({ workspaceId: zodBigintAsString() })
const base = authorizedAPI.errors({
  ...possibleErrorsOnMutatingResource,
  ...intelligenceErrors,
})
export const conversationIntelligenceAPI = {
  getSettings: base
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/conversation-intelligence/settings",
    })
    .input(workspace)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(settingsResource)
    .handler(({ context }) =>
      getIntelligenceSettings({ ...context, member: context.workspaceMember }),
    ),
  listModels: base
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/conversation-intelligence/models",
    })
    .input(workspace)
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(modelCatalogResource)
    .handler(({ context }) =>
      listModels({ ...context, member: context.workspaceMember }),
    ),
  updateSettings: base
    .route({
      method: "PATCH",
      path: "/workspaces/{workspaceId}/conversation-intelligence/settings",
    })
    .input(settingsRequest.extend(workspace.shape))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(settingsResource)
    .handler(({ context, input: { workspaceId: _, ...input } }) =>
      updateIntelligenceSettings(
        { ...context, member: context.workspaceMember },
        input,
      ),
    ),
  disable: base
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/conversation-intelligence/disable",
    })
    .input(disableRequest.extend(workspace.shape))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(settingsResource)
    .handler(({ context, input }) =>
      disableIntelligence(
        { ...context, member: context.workspaceMember },
        input.expectedVersion,
      ),
    ),
  get: base
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/conversation-intelligence/{id}",
    })
    .input(conversationRequest.extend(workspace.shape))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(intelligenceResource)
    .handler(({ context, input }) =>
      getIntelligence(
        { ...context, member: context.workspaceMember },
        input.id,
      ),
    ),
  analyze: base
    .route({
      method: "POST",
      path: "/workspaces/{workspaceId}/conversation-intelligence/{id}/analyze",
    })
    .input(analyzeRequest.extend(workspace.shape))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(analysisRequestResource)
    .handler(({ context, input }) =>
      requestIntelligence(
        { ...context, member: context.workspaceMember },
        input,
      ),
    ),
  getEvidence: base
    .route({
      method: "GET",
      path: "/workspaces/{workspaceId}/conversation-intelligence/{id}/evidence/{referenceId}",
    })
    .input(evidenceRequest.extend(workspace.shape))
    .use(workspaceAuthorizedMidddleware, (input) => input.workspaceId)
    .output(evidenceResource)
    .handler(({ context, input }) =>
      getEvidence({ ...context, member: context.workspaceMember }, input),
    ),
}
