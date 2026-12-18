import { Redacted } from "effect";
import { describe, expect, it } from "vitest";

import { codexAccountId } from "@/codex-connection.ts";

describe(codexAccountId, () => {
  const payload = Buffer.from(
    JSON.stringify({
      "https://api.openai.com/auth": { chatgpt_account_id: "from-token" },
    })
  ).toString("base64url");

  const token = Redacted.make(`header.${payload}.signature`);

  it("prefers the account selected by OpenCode", () => {
    expect(codexAccountId(token, "selected")).toBe("selected");
  });

  it("falls back to the routing claim for legacy credentials", () => {
    expect(codexAccountId(token, undefined)).toBe("from-token");
  });

  it("ignores valid JSON without an account claim", () => {
    const claims = Buffer.from("null").toString("base64url");

    expect(
      codexAccountId(Redacted.make(`header.${claims}.signature`), undefined)
    ).toBeUndefined();
  });

  it("does not mistake an opaque or malformed token for an account ID", () => {
    expect(codexAccountId(Redacted.make("opaque"), undefined)).toBeUndefined();
    expect(
      codexAccountId(Redacted.make("header.bad.signature"), undefined)
    ).toBeUndefined();
  });
});
