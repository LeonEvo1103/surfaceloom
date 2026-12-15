import type { EffectDescriptor } from "./effects.js";
import type { BrowserAction } from "./surfaces/contracts.js";
import { browserActionEffect, browserLaunchEffect, isBrowserActionKind } from "./surfaces/effects.js";

/** Declarations only. The caller supplies a separately reviewed execution policy. */
export function browserEffects(actions: readonly BrowserAction["kind"][]): readonly EffectDescriptor[] {
  return Object.freeze([browserLaunchEffect, ...Array.from(new Set(actions), (kind) => {
    if (!isBrowserActionKind(kind)) throw new TypeError("Unknown browser action.");
    return browserActionEffect({ kind });
  })]);
}
