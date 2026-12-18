import { Plugin } from "@opencode/plugin";

import { readConnectedUsage } from "@/codex-connection.ts";
import { UsageLimitsRpc } from "@/rpc.ts";

export default Plugin.define({
  id: UsageLimitsRpc.id,
  async setup(context) {
    const registration = await context.rpc.register(UsageLimitsRpc, {
      codexUsage: (_input, { signal }) =>
        readConnectedUsage(context.integration.connection, signal),
    });

    return () => registration.dispose();
  },
});
