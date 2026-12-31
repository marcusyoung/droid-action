import { describe, expect, test } from "bun:test";
import {
  parseDroidCommand,
  parseDroidMentions,
} from "../../src/core/review/triggers/parse-command";
import { extractCommandFromContext } from "../../src/github/utils/command-parser";
import { isNewBodyCommand } from "../../src/github/utils/review-intent";
import { appTokenPermissionsFor } from "../../src/github/token-permissions";
import { shouldTriggerTag } from "../../src/tag";
import { renderCommandHelp } from "../../src/tag/commands/conversation";
import { createMockContext } from "../mockContext";

const commentContext = (body: string) =>
  createMockContext({
    eventName: "issue_comment",
    eventAction: "created",
    isPR: true,
    payload: { comment: { body, id: 1 } } as any,
  });

describe("slash-command migration", () => {
  test.each([
    ["/droid", "default"],
    ["/droid review", "review"],
    ["/DROID: REVIEW --FULL.", "review"],
    ["/droid security", "security"],
    ["/droid review security", "security"],
    ["/droid security --full", "security-full"],
    ["/droid help", "help"],
    ["/droid fill", "fill"],
    ["/droid fix", "fix"],
    ["/droid resolve", "resolve"],
    ["/droid pause", "pause"],
    ["/droid resume", "resume"],
  ])("%s reaches its command handler: %s", (text, command) => {
    const context = commentContext(text);
    expect(shouldTriggerTag(context)).toBe(true);
    expect(String(extractCommandFromContext(context)?.command)).toBe(command);
    expect(String(parseDroidCommand(text)?.command)).toBe(command);
  });

  test("preserves full-review flags and focus", () => {
    expect(
      parseDroidCommand("/droid review --full the migration"),
    ).toMatchObject({
      command: "review",
      fullReview: true,
      focus: "the migration",
    });
  });

  test.each([
    "`/droid review`",
    "```\n/droid fix\n```",
    "    /droid pause",
    "https://example.com/droid review",
    "path/droid review",
    "//droid review",
    "/droid-bot review",
    "/droidish review",
  ])("ignores code and lookalikes: %s", (text) => {
    expect(parseDroidCommand(text)).toBeNull();
    expect(shouldTriggerTag(commentContext(text))).toBe(false);
    expect(appTokenPermissionsFor(commentContext(text)).contents).toBe("read");
  });

  test("retains legacy parsing and mixed-prefix command precedence", () => {
    expect(parseDroidCommand("@droid review")?.command).toBe("review");
    expect(parseDroidCommand("@droid please\n/droid review")?.command).toBe(
      "review",
    );
    expect(parseDroidMentions("/droid help\n@droid review")).toHaveLength(2);
  });

  test("slash fixes keep the existing comment-only write permission boundary", () => {
    expect(appTokenPermissionsFor(commentContext("/droid fix")).contents).toBe(
      "write",
    );
    const context = createMockContext({
      eventName: "pull_request",
      eventAction: "opened",
      isPR: true,
      payload: { pull_request: { body: "/droid fix" } } as any,
    });
    expect(extractCommandFromContext(context)?.command).toBe("unknown");
    expect(appTokenPermissionsFor(context).contents).toBe("read");
  });

  test("changing only the prefix in a description does not rerun its command", () => {
    const context = createMockContext({
      eventName: "pull_request",
      eventAction: "edited",
      isPR: true,
      payload: {
        pull_request: { body: "/droid review" },
        changes: { body: { from: "@droid review" } },
      } as any,
    });
    const command = extractCommandFromContext(context)!;
    expect(command.command).toBe("review");
    expect(isNewBodyCommand(context, command)).toBe(false);
  });

  test("help directs users to slash commands without notifying a personal account", () => {
    const help = renderCommandHelp(commentContext("/droid help"));
    expect(help).toContain("/droid review");
    expect(help).toContain("/droid security");
    expect(help).not.toContain("@droid");
  });

  test.each(["@droid", "/droid"])(
    "dismissed reviews do not trigger commands with %s",
    (prefix) => {
      const context = createMockContext({
        eventName: "pull_request_review",
        eventAction: "dismissed",
        isPR: true,
        payload: { review: { body: `${prefix} review` } } as any,
      });
      expect(shouldTriggerTag(context)).toBe(false);
    },
  );
});
