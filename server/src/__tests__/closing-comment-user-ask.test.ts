import { describe, expect, it } from "vitest";
import { findUserAskInClosingComment } from "../services/closing-comment-user-ask.ts";

// Closing comments an agent posted with a move to done on a real task. Each
// asked the owner to choose, and none reached the owner's inbox.
const REAL_CLOSING_ASKS = [
  `### Your decision

The runners now cost about $33–38 a month, and the budget is $25. You can:
- raise that budget to about $40 so that it alerts on real anomalies, or
- keep it at $25 and accept the alert every month.

I have not changed anything.`,
  `### Your decision
The choice from before still stands, with a new figure: raise the budget to about **$50**, or keep it at $25 and accept the monthly alert. Tell me if you want me to look into that. I have not changed anything.`,
  `### Your decision
1. **I recommend this:** I add the CI runners alert to \`infra/identity/budget.tf\`.
2. Change only the credits setting in the console now.

I have not changed anything. Tell me which one you want, and the amounts.`,
];

describe("findUserAskInClosingComment", () => {
  it.each(REAL_CLOSING_ASKS)("finds the ask in a real closing comment (%#)", (body) => {
    expect(findUserAskInClosingComment(body)).not.toBeNull();
  });

  it.each([
    "Should I raise the budget too?",
    "Do you want me to open the upstream PR?",
    "Please confirm the amounts before I apply.",
    "**Your step:** run the apply.",
    "The module needs you to run `tofu apply` once.",
  ])("finds a plain ask: %s", (body) => {
    expect(findUserAskInClosingComment(body)).not.toBeNull();
  });

  it.each([
    "Done. Merged the PR and verified the deploy is healthy.",
    "I decided to keep the budget at £50, because December is heading for £45.",
    "You asked this, and I kept it as agreed:\n\n> Should I raise it?",
    "Ran this:\n```sh\n# should I? yes\necho ok\n```",
    "",
  ])("ignores a comment with no ask for the user: %s", (body) => {
    expect(findUserAskInClosingComment(body)).toBeNull();
  });
});
