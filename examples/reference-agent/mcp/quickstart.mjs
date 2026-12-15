import { createPlaywrightBrowserCaseOptions } from "@surfaceloom/browser-playwright/v3";
import { createV3Service } from "@surfaceloom/service/cli";
import { resolveBrowserLaunchOptions } from "../adapter/browser-launch.mjs";
import { browserPolicy, effects } from "../adapter/v3-browser-run-options.mjs";
import { createShowcaseCase } from "../showcase/cases.mjs";
import {
  browserHostId, browserSurfaceId, probeArtifactId, runnerHostId, showcaseCases, showcaseRun,
} from "../showcase/matrix.mjs";

// The Git snapshot pins the suite revision. Case code and the browser run on this host.
export function createService(options) {
  return createV3Service(options, showcaseCases.map(entry => {
    const definition = createShowcaseCase(entry);
    return {
      testId: `service-test:showcase/${entry.key}`,
      definition,
      requirements: {
        platforms: ["darwin", "linux", "win32"],
        capabilities: ["browser.navigate", "browser.dom.inspect", "browser.dom.invoke"],
        environment: [],
      },
      options: async () => createPlaywrightBrowserCaseOptions({
        spec: definition.spec, run: showcaseRun, effects, policy: browserPolicy(),
        runner: { hostId: runnerHostId },
        browser: { ...await resolveBrowserLaunchOptions(), hostId: browserHostId, surfaceId: browserSurfaceId },
        requiredEvidence: [{ artifactId: probeArtifactId, requireComplete: !entry.incomplete }],
      }),
    };
  }));
}
