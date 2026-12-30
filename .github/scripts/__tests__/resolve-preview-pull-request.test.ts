import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

const pull = {
  base: { ref: "main", repo: { id: 1 } },
  head: { ref: "feature", repo: { id: 1 }, sha: "abc" },
  number: 42,
  user: { login: "author" },
};

const fixture = async (attached: boolean, repo = 1) => {
  vi.resetModules();
  vi.stubEnv("GITHUB_REPOSITORY", "owner/repo");
  vi.stubEnv("GITHUB_TOKEN", "synthetic");
  vi.stubEnv("GITHUB_API_URL", "https://github.invalid");

  const request = vi.fn<(url: string) => Promise<Response>>();
  vi.stubGlobal("fetch", request);

  const event = path.join(tmpdir(), crypto.randomUUID());

  const output = `${event}.out`;

  onTestFinished(async () => {
    await rm(event, { force: true });
    await rm(output, { force: true });
  });
  vi.stubEnv("GITHUB_EVENT_PATH", event);
  vi.stubEnv("GITHUB_OUTPUT", output);
  await writeFile(output, "");
  await writeFile(
    event,
    JSON.stringify({
      repository: { default_branch: "main", id: 1 },
      workflow_run: {
        head_branch: pull.head.ref,
        head_repository: { id: repo, owner: { login: "author" } },
        head_sha: pull.head.sha,
        pull_requests: attached ? [pull] : [],
      },
    })
  );

  return { request, output };
};

const run = () => import("@/github/resolve-preview-pull-request.ts");

describe("documentation preview resolution", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("refreshes an attached candidate and detects a rename out of docs", async () => {
    const { request, output } = await fixture(true);

    request
      .mockResolvedValueOnce(Response.json(pull))
      .mockResolvedValueOnce(
        Response.json([
          { filename: "other", previous_filename: "apps/web/index.ts" },
        ])
      )
      .mockResolvedValueOnce(Response.json({ permission: "write" }));

    await run();

    expect(request.mock.calls[0]?.[0]).toMatch(/\/pulls\/42$/u);
    await expect(readFile(output, "utf-8")).resolves.toBe(
      "docs_changed=true\npull_request_number=42\ntrusted=true\n"
    );
  });

  it("matches a fork without attached PR metadata by repository and head", async () => {
    const { request, output } = await fixture(false, 2);

    const fork = {
      ...pull,
      number: 77,
      head: { ...pull.head, repo: { id: 2 } },
    };

    request
      .mockResolvedValueOnce(Response.json([pull, fork]))
      .mockResolvedValueOnce(Response.json([{ filename: "apps/web/index.ts" }]))
      .mockResolvedValueOnce(Response.json({ permission: "read" }));

    await run();

    expect(request.mock.calls[0]?.[0]).toContain("head=author%3Afeature");
    await expect(readFile(output, "utf-8")).resolves.toBe(
      "docs_changed=true\npull_request_number=77\ntrusted=false\n"
    );
  });

  it.each([true, false])(
    "skips a stale head with attached candidate %s",
    async (attached) => {
      const { request, output } = await fixture(attached);

      const moved = { ...pull, head: { ...pull.head, sha: "new" } };

      request.mockResolvedValueOnce(Response.json(attached ? moved : [moved]));

      const exit = vi.spyOn(process, "exit").mockImplementation(() => {
        throw new Error("resolver exited");
      });

      await expect(run()).rejects.toThrow("resolver exited");
      expect(exit).toHaveBeenCalledWith(0);
      await expect(readFile(output, "utf-8")).resolves.toBe("");
      expect(request).toHaveBeenCalledOnce();
    }
  );
});
