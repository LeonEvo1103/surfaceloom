import { createV3Service } from "@surfaceloom/service/cli";
import { v3Registration } from "./contract-fixture.mjs";

export function createService(options) {
  return createV3Service(options, ["first", "second"].map(key => {
    const name = key === "first" ? "首次快照读取就绪状态" : "独立快照再次读取就绪状态";
    const { definition, options: preset } = v3Registration(`packed.consumer.${key}`, name).resolve();
    return { testId: `service-test:packed/${key}`, definition,
      requirements: { platforms: ["darwin", "linux", "win32"], capabilities: ["browser.dom.inspect"],
        environment: [] },
      options: () => preset };
  }));
}
