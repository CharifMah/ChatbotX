import { client } from "@/lib/orpc/orpc"

/**
 * Cancels the picker's own connect session when the person leaves without
 * connecting, so an abandoned picker stops holding one of the workspace's
 * pending-session slots and clears its stored auth. Best effort: the session
 * expires on its own, so a failure never blocks leaving.
 */
export function cancelPickerSession(input: {
  workspaceId: string
  sessionId: string
}): void {
  client.connectSessionsAPI
    .cancelConnectSessionAPI({
      workspaceId: input.workspaceId,
      id: input.sessionId,
    })
    .catch(() => undefined)
}
