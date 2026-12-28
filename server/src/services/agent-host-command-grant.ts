// The agents:configure_host_commands grant (fork patch, MAC-1782). One place
// decides when the grant counts, so the PATCH /agents/:id guards and the
// authorization service apply the same conditions.

export const AGENT_HOST_COMMAND_GRANT_KEY = "agents:configure_host_commands" as const;

// PATCH /agents/:id sets this scope flag. The authorization service accepts
// the grant for agent_config:update only when the flag is set, so the other
// routes that check agent_config:update do not get wider.
export const AGENT_HOST_COMMAND_GRANT_SCOPE_FLAG = "agentPatchHostCommandGrant" as const;

export type AgentHostCommandGrantActor = {
  type: string;
  agentId?: string | null;
  keyScope?: { kind: string } | null;
  onBehalfOfUserId?: string | null;
};

/**
 * True when the actor is an agent that holds a grant saved by a user who is
 * still an instance admin, uses a standard key, and has no responsible user
 * or a responsible user who is an instance admin. The caller checks that
 * the grant and the target agent are in the actor's company.
 */
export async function agentHostCommandGrantApplies(input: {
  actor: AgentHostCommandGrantActor;
  grant: { grantedByUserId?: string | null; scope?: Record<string, unknown> | null } | null | undefined;
  isInstanceAdmin: (userId: string) => Promise<boolean>;
}): Promise<boolean> {
  const { actor, grant } = input;
  if (actor.type !== "agent" || !actor.agentId || !grant) return false;
  if (actor.keyScope && actor.keyScope.kind !== "standard") return false;
  // The grant covers every agent in the company, so a scoped copy never applies.
  if (grant.scope && Object.keys(grant.scope).length > 0) return false;
  if (!grant.grantedByUserId || !(await input.isInstanceAdmin(grant.grantedByUserId))) return false;
  const responsibleUserId = actor.onBehalfOfUserId?.trim();
  if (responsibleUserId && !(await input.isInstanceAdmin(responsibleUserId))) return false;
  return true;
}
