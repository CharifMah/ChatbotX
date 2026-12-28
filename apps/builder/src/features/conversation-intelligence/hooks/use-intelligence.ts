"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { orpc } from "@/lib/orpc/query"

export function useIntelligenceSettings(workspaceId: string) {
  return useQuery(
    orpc.conversationIntelligenceAPI.getSettings.queryOptions({
      input: { workspaceId },
    }),
  )
}
export function useInvalidateIntelligence() {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({
        queryKey: orpc.conversationIntelligenceAPI.getSettings.key(),
      }),
      client.invalidateQueries({
        queryKey: orpc.conversationIntelligenceAPI.get.key(),
      }),
      client.invalidateQueries({
        queryKey: orpc.conversationIntelligenceAPI.getEvidence.key(),
      }),
    ])
}
