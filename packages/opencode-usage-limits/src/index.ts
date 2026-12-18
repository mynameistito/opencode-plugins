import { Plugin } from "@opencode/plugin/tui";

import {
  createUsageLimitsPlugin,
  makeProductionDependencies,
} from "@/plugin.tsx";
import { connectedUsage, UsageLimitsRpc } from "@/rpc.ts";

export default Plugin.define({
  id: UsageLimitsRpc.id,
  setup(context) {
    const dependencies = makeProductionDependencies(
      undefined,
      connectedUsage((signal) =>
        context.client
          .rpc(UsageLimitsRpc)
          .codexUsage({}, { location: context.location, signal })
      )
    );

    return createUsageLimitsPlugin(dependencies)(context);
  },
});
