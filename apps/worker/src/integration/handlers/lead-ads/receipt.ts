import {
  facebookLeadAdsLeadService,
  workspaceMemberService,
} from "@chatbotx.io/business"
import {
  buildLeadRoute,
  leadReceiptScopeMismatch,
  readLeadBindingAppId,
} from "@chatbotx.io/business/ads-lead/receipt-scope"
import type { IntegrationType } from "@chatbotx.io/database/partials"
import type { IntegrationJobProcessLeadgen } from "@chatbotx.io/worker-config"
import { UnrecoverableError } from "bullmq"
import { integrationService } from "../../../services/integrations"

type LeadgenData = IntegrationJobProcessLeadgen["data"]
type ResolvedPage = Awaited<
  ReturnType<
    typeof integrationService.identifyInboxAndIntegrationAuthFromIdentifier
  >
>

/**
 * A stamped delivery must still match the Page's current binding (workspace, integration,
 * owner, app); when the Page moved since it was accepted the job fails before anything is
 * fetched or processed.
 */
export async function assertStampMatchesBinding(
  data: LeadgenData,
  page: ResolvedPage,
): Promise<void> {
  if (!data.receiptScope) {
    return
  }
  const ownerUserId = await workspaceMemberService.findOwnerUserIdByWorkspaceId(
    {
      workspaceId: page.inbox.workspaceId,
    },
  )
  const mismatch =
    !ownerUserId ||
    leadReceiptScopeMismatch(data.receiptScope, {
      workspaceId: page.inbox.workspaceId,
      integrationId: page.integrationRow.id,
      ownerUserId,
      appId: readLeadBindingAppId(page.integrationRow.auth),
    })
  if (mismatch) {
    throw new UnrecoverableError("lead_receipt_scope_mismatch")
  }
}

/**
 * Stores the delivery without processing it: a receipt when it carries a stamp, a quarantined
 * row when it does not (queued by older code, so nothing proves who accepted it; such a row is
 * never promoted from the job, only recovered under the current binding or discarded).
 */
export const storeLeadgenReceipt = (
  data: LeadgenData,
  page: ResolvedPage,
  onlyInReceiptsMode: boolean,
): Promise<boolean> =>
  facebookLeadAdsLeadService.acceptReceipt({
    workspaceId: page.inbox.workspaceId,
    leadgenId: data.leadgenId,
    formId: data.formId,
    adgroupId: data.adgroupId,
    route: buildLeadRoute(data),
    state: data.receiptScope ? "received" : "quarantined",
    onlyInReceiptsMode,
  })

/**
 * Before the blocked-owner guard: in receipts mode a leadgen delivery becomes a durable
 * receipt (for a blocked owner, or with no matching automation, too) and the job ends.
 * Returns false in legacy mode, where the first processor runs as before.
 */
export async function acceptLeadgenReceipt(
  data: LeadgenData,
): Promise<boolean> {
  if ((await facebookLeadAdsLeadService.readRolloutMode()) !== "receipts") {
    return false
  }
  const page =
    await integrationService.identifyInboxAndIntegrationAuthFromIdentifier(
      data.integrationType as IntegrationType,
      data.integrationIdentifier,
    )
  await assertStampMatchesBinding(data, page)
  return await storeLeadgenReceipt(data, page, true)
}
