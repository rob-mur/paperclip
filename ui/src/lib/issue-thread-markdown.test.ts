import { describe, expect, it, vi } from "vitest";
import type { IssueComment } from "@paperclipai/shared";
import { fetchAllIssueComments, issueThreadMarkdown } from "./issue-thread-markdown";

function comment(overrides: Partial<IssueComment>): IssueComment {
  return {
    id: "c",
    companyId: "co",
    issueId: "i",
    authorType: "user",
    authorAgentId: null,
    authorUserId: null,
    body: "",
    presentation: null,
    metadata: null,
    createdAt: new Date("2026-12-15T09:00:00Z"),
    updatedAt: new Date("2026-12-15T09:00:00Z"),
    ...overrides,
  } as IssueComment;
}

const names = {
  agentName: (id: string) => (id === "agent-1" ? "Chief of Staff" : null),
  userName: (id: string) => (id === "user-1" ? "Rob" : null),
};

describe("issueThreadMarkdown", () => {
  it("copies only the title and description when the task has no comments", () => {
    expect(issueThreadMarkdown({ identifier: "MAC-8", title: "Copy", description: "Body\n\n", comments: [], ...names }))
      .toBe("# MAC-8: Copy\n\nBody");
    expect(issueThreadMarkdown({ identifier: "MAC-8", title: "Copy", description: "", comments: [], ...names }))
      .toBe("# MAC-8: Copy");
  });

  it("adds every comment in order with its author and timestamp", () => {
    const md = issueThreadMarkdown({
      identifier: "MAC-8",
      title: "Chat",
      description: "",
      comments: [
        comment({ id: "1", authorType: "user", authorUserId: "user-1", body: "Please check", createdAt: new Date("2026-12-15T09:00:00Z") }),
        comment({ id: "2", authorType: "agent", authorAgentId: "agent-1", body: "Done.\n", createdAt: "2026-12-15T09:13:42.663Z" as unknown as Date }),
        comment({ id: "3", authorType: "agent", authorAgentId: null, derivedAuthorAgentId: "agent-1", body: "Derived", createdAt: new Date("2026-12-15T09:14:00Z") }),
        comment({ id: "4", authorType: "system", body: "Status changed", createdAt: new Date("2026-12-15T09:15:00Z") }),
        comment({ id: "5", authorType: "user", authorUserId: "user-1", body: "gone", deletedAt: new Date(), createdAt: new Date("2026-12-15T09:16:00Z") }),
      ],
      ...names,
    });
    expect(md).toBe([
      "# MAC-8: Chat",
      "",
      "---",
      "",
      "**Rob** · 2026-12-15 09:00 UTC",
      "",
      "Please check",
      "",
      "---",
      "",
      "**Chief of Staff** · 2026-12-15 09:13 UTC",
      "",
      "Done.",
      "",
      "---",
      "",
      "**Chief of Staff** · 2026-12-15 09:14 UTC",
      "",
      "Derived",
      "",
      "---",
      "",
      "**System** · 2026-12-15 09:15 UTC",
      "",
      "Status changed",
    ].join("\n"));
  });
});

describe("fetchAllIssueComments", () => {
  it("pages through the comments oldest first until a short page", async () => {
    const pages = [
      [comment({ id: "a" }), comment({ id: "b" })],
      [comment({ id: "c" })],
    ];
    const list = vi.fn(async () => pages.shift() ?? []);
    const result = await fetchAllIssueComments("issue-1", list, 2);
    expect(result.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(list).toHaveBeenNthCalledWith(1, "issue-1", { order: "asc", limit: 2 });
    expect(list).toHaveBeenNthCalledWith(2, "issue-1", { order: "asc", limit: 2, after: "b" });
    expect(list).toHaveBeenCalledTimes(2);
  });
});
