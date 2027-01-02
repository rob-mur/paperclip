import { describe, expect, it } from "vitest";
import {
  joinPromptSections,
  selectInitialCommunicationGuidance,
  selectPaperclipPromptSections,
} from "./server-utils.js";
import { CONTINUATION_RESULT_NOTE, compactPromptData } from "./prompt-once.js";

const ISSUE_ID = "issue-854";
const USER_REQUEST = "Please also cover the rollback path in the plan, and keep the owner's sign-off step.";
const AGENT_PLAN = "I drafted the rollout plan with three stages: canary on one host, then half, then all hosts.";
const AGENT_NOTE = "CI is green on the branch. The canary host is ready; the deploy itself still needs the sign-off.";
const SUMMARY = "# Continuation Summary\n\n- Issue: PAP-854 — Plan the rollout\n- Next: add the rollback path that the user asked for.";
const RUN_SUMMARY = "Drafted the plan and checked CI; waiting for the user's next comment before the deploy step.";

function handoffMarkdown() {
  const entry = (id: string, body: string, createdAt: string, author: "user" | "agent") => ({
    id, body, truncated: false, sourceTrust: null, createdAt, origin: "comment", kind: "message", author,
  });
  return [
    "## Fresh session handoff",
    "This is the available task history for a fresh provider conversation.",
    JSON.stringify({
      schema: "paperclip.native-session-handoff.v1", issueId: ISSUE_ID, generation: null, truncated: false, omittedEntriesAtLeast: 0,
      entries: [
        entry("comment-3", USER_REQUEST, "2026-12-11T10:30:00.000Z", "user"),
        { id: "doc-1", key: "continuation-summary", revisionId: "rev-1", body: SUMMARY, truncated: false, sourceTrust: null, kind: "document" },
        { status: "succeeded", body: RUN_SUMMARY, truncated: false, sourceTrust: null, kind: "run_summary" },
        entry("comment-2", AGENT_NOTE, "2026-12-11T10:20:00.000Z", "agent"),
        entry("comment-1", AGENT_PLAN, "2026-12-11T10:10:00.000Z", "agent"),
      ],
    }),
  ].join("\n");
}

function context() {
  const message = (id: string, body: string, createdAt: string, authorType: "user" | "agent") => ({
    id, authorType, authorId: authorType === "user" ? "user-1" : "agent-1", body,
    createdAt, updatedAt: createdAt, deleted: false, sourceTrust: null,
  });
  const answer = { answers: [{ questionId: "stages", optionIds: ["three-stages"] }] };
  return {
    paperclipFreshSessionHandoffMarkdown: handoffMarkdown(),
    paperclipWake: {
      reason: "issue_commented",
      issue: { id: ISSUE_ID, identifier: "PAP-854", title: "Plan the rollout", status: "in_progress" },
      commentIds: ["comment-3"],
      latestCommentId: "comment-3",
      commentWindow: { requestedCount: 1, includedCount: 1, missingCount: 0 },
      comments: [{ id: "comment-3", body: USER_REQUEST, author: { type: "user", id: "user-1" }, createdAt: "2026-12-11T10:30:00.000Z" }],
      fallbackFetchNeeded: false,
      executionContinuation: {
        version: 1,
        issueId: ISSUE_ID,
        trigger: { reason: "issue_commented", interactionId: null },
        originCommentIds: ["comment-3"],
        objective: "Plan the rollout.",
        messages: [
          message("comment-1", AGENT_PLAN, "2026-12-11T10:10:00.000Z", "agent"),
          message("comment-2", AGENT_NOTE, "2026-12-11T10:20:00.000Z", "agent"),
          message("comment-3", USER_REQUEST, "2026-12-11T10:30:00.000Z", "user"),
        ],
        humanResponses: [{ id: "interaction-1", kind: "ask_user_questions", status: "answered", resolvedByUserId: "user-1", result: answer }],
        unresolvedInteractionIds: [],
        interactionOutcomes: [{ id: "interaction-1", kind: "ask_user_questions", status: "answered", result: { ...answer, version: 1, summaryMarkdown: null } }],
        completedActions: [],
        completedWork: SUMMARY,
        recoveryOutcomes: [],
      },
    },
  };
}

// Built the way the local adapters build the first message of a fresh run.
function freshPrompt(ctx: Record<string, unknown>) {
  const { taskContextNote, wakePrompt } = selectPaperclipPromptSections(ctx, { includeCommunicationGuidance: false });
  return joinPromptSections([selectInitialCommunicationGuidance(ctx), wakePrompt, taskContextNote]);
}

const count = (text: string, part: string) => text.split(part).length - 1;
const jsonEscaped = (text: string) => JSON.stringify(text).slice(1, -1);
// Counts a body whether it is shown as plain text or inside a JSON string.
const shown = (text: string, body: string) =>
  count(text, body) + (jsonEscaped(body) === body ? 0 : count(text, jsonEscaped(body)));

describe("wake prompt shows each body once", () => {
  it("shows each comment, summary and answer once and keeps every ID", () => {
    const prompt = freshPrompt(context());

    for (const body of [USER_REQUEST, AGENT_PLAN, AGENT_NOTE, RUN_SUMMARY]) {
      expect(shown(prompt, body), body).toBe(1);
    }
    expect(count(prompt, jsonEscaped(SUMMARY))).toBe(1);
    expect(count(prompt, '"three-stages"')).toBe(1);

    // Nothing is lost: every item keeps its ID and points to where its body is.
    for (const id of ["comment-1", "comment-2", "comment-3", "doc-1", "interaction-1"]) {
      expect(prompt, id).toContain(`"${id}"`);
    }
    expect(prompt).toContain(`Latest request from the user, message comment-3:\n\`\`\`text\n${USER_REQUEST}\n\`\`\``);
    expect(prompt).toContain('{"id":"comment-3","createdAt":"2026-12-11T10:30:00.000Z","origin":"comment","kind":"message","author":"user","bodyInWakeRequest":true}');
    expect(prompt).toContain('"bodyInWakeRequest":true');
    expect(prompt).toContain('{"id":"comment-1","authorType":"agent","authorId":"agent-1","createdAt":"2026-12-11T10:10:00.000Z","bodyInHandoff":true}');
    expect(prompt).toContain('"bodyShownAbove":true');
    expect(prompt).toContain('"completedWorkInHandoff":"doc-1"');
    expect(prompt).toContain('"resultInHumanResponses":true');

    // Empty fields are left out.
    for (const empty of [":null", ":false", ":[]", ":{}", '"updatedAt"']) {
      expect(prompt, empty).not.toContain(empty);
    }
  });

  it("explains a result reference whenever it uses one, with or without a handoff", () => {
    const ctx = context();
    const resumed = selectPaperclipPromptSections(ctx, { resumedSession: true, includeCommunicationGuidance: false }).wakePrompt;
    for (const prompt of [freshPrompt(ctx), resumed]) {
      expect(prompt).toContain('"resultInHumanResponses":true');
      expect(prompt.split(CONTINUATION_RESULT_NOTE)).toHaveLength(2);
    }
    const continuation = { ...ctx.paperclipWake.executionContinuation, interactionOutcomes: [] };
    expect(freshPrompt({ ...ctx, paperclipWake: { ...ctx.paperclipWake, executionContinuation: continuation } }))
      .not.toContain(CONTINUATION_RESULT_NOTE);
  });

  it("keeps false, null and empty values in a saved action result", () => {
    const ctx = context();
    const wake = ctx.paperclipWake as { executionContinuation: Record<string, unknown> };
    wake.executionContinuation.completedActions = [{ runId: "run-0", receiptId: "receipt-1", operationId: "op-1",
      result: { triggerId: "trigger-1", enabled: false, cron: null, labels: [] } }];
    expect(freshPrompt(ctx)).toContain('"result":{"triggerId":"trigger-1","enabled":false,"cron":null,"labels":[]}');
  });

  it("keeps every body in the wake JSON when the handoff is not in the prompt", () => {
    const ctx = context();
    const { wakePrompt } = selectPaperclipPromptSections(ctx, { resumedSession: true, includeCommunicationGuidance: false });
    expect(selectInitialCommunicationGuidance(ctx, { resumedSession: true })).toBe("");
    for (const body of [AGENT_PLAN, AGENT_NOTE, SUMMARY]) {
      expect(wakePrompt, body).toContain(jsonEscaped(body));
    }
    expect(wakePrompt).not.toContain("bodyInHandoff");
    expect(wakePrompt).not.toContain("completedWorkInHandoff");
  });

  it("renders a continuation that has no messages array", () => {
    // Native-runtime wakes can carry only resumeDelta.messages.
    const ctx = context();
    const { messages: _messages, ...continuation } = ctx.paperclipWake.executionContinuation;
    const wake = { ...ctx.paperclipWake, comments: [], commentIds: [], latestCommentId: null,
      executionContinuation: { ...continuation, resumeDelta: { baseRunId: "run-1", messages: [] } } };
    const prompt = freshPrompt({ ...ctx, paperclipWake: wake });
    expect(prompt).toContain('"completedWorkInHandoff":"doc-1"');
    expect(prompt).not.toContain('"messages"');
  });

  it("keeps a body in the wake JSON when the handoff shows it truncated", () => {
    const ctx = context();
    ctx.paperclipFreshSessionHandoffMarkdown = ctx.paperclipFreshSessionHandoffMarkdown
      .replace(jsonEscaped(AGENT_PLAN), "I drafted the rollout plan\\n[content omitted]")
      .replace('"id":"comment-1","body":"I drafted the rollout plan\\n[content omitted]","truncated":false',
        '"id":"comment-1","body":"I drafted the rollout plan\\n[content omitted]","truncated":true');
    const prompt = freshPrompt(ctx);
    expect(count(prompt, jsonEscaped(AGENT_PLAN))).toBe(1);
    expect(prompt).toContain('"truncated":true');
  });

  it("refers to a run summary that the handoff shows without an ID", () => {
    const ctx = context();
    const continuation = { ...ctx.paperclipWake.executionContinuation, completedWork: RUN_SUMMARY };
    const prompt = freshPrompt({ ...ctx, paperclipWake: { ...ctx.paperclipWake, executionContinuation: continuation } });
    expect(shown(prompt, RUN_SUMMARY)).toBe(1);
    expect(prompt).toContain('"completedWorkInHandoff":"entries[2]"');
  });
});

describe("compactPromptData", () => {
  it("keeps saved results and decisions unchanged", () => {
    const result = { enabled: false, note: null, tags: [], meta: {}, text: "" };
    expect(compactPromptData({
      completedActions: [{ operationId: "op", result, extra: null }],
      recoveryOutcomes: [{ recoveryActionId: "r", decision: { approved: false, reason: null } }],
      humanResponses: [{ id: "i", result: null }, { id: "j", result: undefined }],
    })).toEqual({
      completedActions: [{ operationId: "op", result }],
      recoveryOutcomes: [{ recoveryActionId: "r", decision: { approved: false, reason: null } }],
      humanResponses: [{ id: "i", result: null }, { id: "j" }],
    });
  });
});
