import { layoutEngine } from "./engine.ts";

/**
 * What a Layout's Liquid can see at publish time. The Layout never sees send-time data:
 * `slot.*` values are opaque tokens that compile swaps back for the Slots' own Liquid after
 * MJML has run. See docs/adr/0003-layout-liquid-runs-at-publish.md.
 */
export interface LayoutScope {
  theme: Record<string, string>;
  /** The Workspace's details, as Slots read them (docs/adr/0056). */
  workspace: Record<string, string>;
  slot: Record<string, string>;
}

export async function renderLayout(source: string, scope: LayoutScope): Promise<string> {
  return (await layoutEngine.parseAndRender(source, scope)) as string;
}
