import type { IssueComment } from "@paperclipai/shared";

/** Largest page the comments route serves (`MAX_ISSUE_COMMENT_LIMIT` on the server). */
const FULL_THREAD_PAGE_SIZE = 500;

type ListComments = (
  issueId: string,
  filters: { order: "asc"; limit: number; after?: string },
) => Promise<IssueComment[]>;

/** Loads every comment on a task, oldest first, however much of the thread the page has loaded. */
export async function fetchAllIssueComments(
  issueId: string,
  listComments: ListComments,
  pageSize = FULL_THREAD_PAGE_SIZE,
): Promise<IssueComment[]> {
  const all: IssueComment[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await listComments(issueId, { order: "asc", limit: pageSize, ...(after ? { after } : {}) });
    all.push(...page);
    if (page.length < pageSize) return all;
    after = page[page.length - 1]!.id;
  }
}

function formatTimestamp(value: Date | string): string {
  return `${new Date(value).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function authorLabel(
  comment: IssueComment,
  agentName: (id: string) => string | null,
  userName: (id: string) => string | null,
): string {
  const agentId = comment.authorAgentId ?? comment.derivedAuthorAgentId ?? null;
  if (comment.authorType === "agent" || (comment.authorType !== "user" && agentId)) {
    return (agentId && agentName(agentId)) || "Agent";
  }
  if (comment.authorType === "user") {
    return (comment.authorUserId && userName(comment.authorUserId)) || "User";
  }
  return "System";
}

/**
 * The task as markdown: the title and description, then each comment in order
 * with its author and timestamp. A task with no comments gives the title and
 * description alone, as "Copy as markdown" always did.
 */
export function issueThreadMarkdown(input: {
  identifier: string | null;
  title: string;
  description: string;
  comments: readonly IssueComment[];
  agentName: (id: string) => string | null;
  userName: (id: string) => string | null;
}): string {
  const head = `# ${input.identifier}: ${input.title}\n\n${input.description}`.trimEnd();
  const parts = input.comments
    .filter((comment) => !comment.deletedAt)
    .map((comment) => {
      const author = authorLabel(comment, input.agentName, input.userName);
      return `**${author}** · ${formatTimestamp(comment.createdAt)}\n\n${comment.body.trimEnd()}`;
    });
  return [head, ...parts].join("\n\n---\n\n");
}
