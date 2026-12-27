import { facebookLeadAdsLeadService } from "@chatbotx.io/business"
import {
  discardQuarantinedLeadInputSchema,
  discardQuarantinedLeadOutputSchema,
} from "@chatbotx.io/business/ads-lead/schema"
import { workspaceTokenAuthAPIForScope } from "@/orpc"
import { discardQuarantinedLeadErrors } from "../lib/lead-error-sets"

/** Dropping a lead is administration: its own scope, so a reporting token cannot. */
const adminTokenAuthAPI = workspaceTokenAuthAPIForScope("adsAdmin")

/** `ads.discardQuarantinedLead`. */
export const adsLeadsPublicRouter = {
  discardQuarantinedLead: adminTokenAuthAPI
    .route({
      method: "POST",
      path: "/v1/ads/leads/{leadId}/discard-quarantine",
      summary: "Discard quarantined lead",
      description:
        "A lead delivery that an older version of the system queued cannot prove who accepted it, so it is kept apart (quarantined), never processed from the original delivery, and recovered on its own when the same lead is delivered again through the connected Page. This drops one such lead for good: its answers are cleared and a redelivery is not stored again. Repeating the call is safe. Any lead that is not quarantined is a 409 `adsLeadNotQuarantined`; an id outside the workspace is a 404. Ask the person first: it cannot be undone. Needs a full-access token with the `adsAdmin` scope.",
      tags: ["Ads"],
    })
    .input(
      discardQuarantinedLeadInputSchema.meta({
        examples: [{ leadId: "1234567890123456" }],
      }),
    )
    .output(
      discardQuarantinedLeadOutputSchema.meta({
        examples: [{ leadId: "1234567890123456", discarded: true }],
      }),
    )
    .errors(discardQuarantinedLeadErrors)
    .handler(({ context, input }) =>
      facebookLeadAdsLeadService
        .discardQuarantinedLead({
          workspaceId: context.workspace.id,
          leadId: input.leadId,
        })
        .then(({ leadId }) => ({ leadId, discarded: true as const })),
    ),
}
