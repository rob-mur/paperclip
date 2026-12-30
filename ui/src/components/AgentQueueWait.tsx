import type { ExecutionAgentQueue, ExecutionWakeHold } from "@paperclipai/shared";
import { Hourglass } from "lucide-react";
import { Link } from "@/lib/router";
import { agentQueueConfigureHref, agentQueueWaitParts, wakeHoldWaitParts } from "@/lib/agent-queue-wait";
import { cn } from "@/lib/utils";

/**
 * A run that waits for one of its agent's concurrency slots:
 * "Waiting for Codie · 20 slots max · 41 of 295 in line · Configure".
 * It is a quiet system wait, not work in progress: no spinner, no elapsed timer.
 */
export function AgentQueueWait({
  queue,
  showConfigure = true,
  className,
}: {
  queue: ExecutionAgentQueue;
  showConfigure?: boolean;
  className?: string;
}) {
  const [waiting, limit, line] = agentQueueWaitParts(queue);
  return (
    <span
      className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground", className)}
      data-testid="agent-queue-wait"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="flex size-5 shrink-0 items-center justify-center">
        <Hourglass className="size-3.5" aria-hidden="true" />
      </span>
      <span className="font-medium text-foreground/80">{waiting}</span>
      <span aria-hidden="true">·</span>
      <span>{limit}</span>
      <span aria-hidden="true">·</span>
      <span>{line}</span>
      {showConfigure && queue.concurrencyConfigurable !== false ? (
        <>
          <span aria-hidden="true">·</span>
          <Link
            to={agentQueueConfigureHref(queue)}
            className="text-foreground/80 underline-offset-2 hover:text-foreground hover:underline"
            aria-label={`Configure ${queue.agentName}'s concurrent run limit`}
          >
            Configure
          </Link>
        </>
      ) : null}
    </span>
  );
}

/**
 * A run held by the wake hold: "Comment hold · until 19:53". Later comments
 * or background wakes for the task join this run until then.
 */
export function WakeHoldWait({ hold, className }: { hold: ExecutionWakeHold; className?: string }) {
  const [kind, until] = wakeHoldWaitParts(hold);
  return (
    <span
      className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground", className)}
      data-testid="wake-hold-wait"
      title={hold.kind === "usage"
        ? "Usage is over the line for this kind of run. It starts when usage drops back under it."
        : "New comments or wakes for this task join this run until the hold ends."}
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="flex size-5 shrink-0 items-center justify-center">
        <Hourglass className="size-3.5" aria-hidden="true" />
      </span>
      <span className="font-medium text-foreground/80">{kind}</span>
      <span aria-hidden="true">·</span>
      <span>{until}</span>
    </span>
  );
}

/** List-row form: one muted word, the full sentence on hover. */
export function AgentQueueWaitChip({ queue, hold = null }: { queue: ExecutionAgentQueue | null; hold?: ExecutionWakeHold | null }) {
  const title = hold ? wakeHoldWaitParts(hold).join(" ") : queue ? agentQueueWaitParts(queue).join(" · ") : "Waiting to start";
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      title={title}
      aria-label={title}
      data-testid="agent-queue-wait-chip"
    >
      <Hourglass className="size-3" aria-hidden="true" />
      {hold ? "Held" : "Waiting"}
    </span>
  );
}
