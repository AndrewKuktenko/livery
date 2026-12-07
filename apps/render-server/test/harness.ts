/**
 * The Render server's test seam: the server in memory, its SDKs talking to Seam 2's fake bundle
 * server (`packages/sdk/test/fake-bundle-server.ts`) through an injected `fetch`. No port, no
 * network; tests call it as an HTTP caller would and read its access log.
 */
import {
  createRenderServer,
  type LogEntry,
  type HostedConfig,
  type RenderServer,
  type SelfHostedConfig,
} from "../src/index.ts";
import type { FakeBundleServer } from "../../../packages/sdk/test/fake-bundle-server.ts";

export {
  createFakeBundleServer,
  makeBundle,
  tempCacheDir,
  welcomeBundle,
  type FakeBundleServer,
} from "../../../packages/sdk/test/fake-bundle-server.ts";

export const RENDER_URL = "http://render.livery.test";

export interface TestRenderServer {
  /** Any request, by path. */
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** `POST /v1/render` with `body` as JSON and `key` (default: the fake server's SDK key). */
  render(body: unknown, key?: string | null): Promise<Response>;
  /** Every access log entry written, in order. */
  readonly log: LogEntry[];
  /** Moves the rate limiter's clock forward. */
  advance(ms: number): void;
  close(): void;
}

const running: TestRenderServer[] = [];

/** Closes every server the tests started. Register with `afterEach`. */
export function closeRenderServers(): void {
  for (const server of running.splice(0)) server.close();
}

export function hostedServer(
  livery: FakeBundleServer,
  config: Partial<Omit<HostedConfig, "mode">> = {},
): TestRenderServer {
  return start(livery, (common) => ({ mode: "hosted", ...common, ...config }));
}

export function selfHostedServer(
  livery: FakeBundleServer,
  config: Partial<Omit<SelfHostedConfig, "mode">> = {},
): TestRenderServer {
  return start(livery, (common) => ({
    mode: "self-hosted",
    sdkKey: livery.apiKey,
    cacheDir: false,
    ...common,
    ...config,
  }));
}

function start(
  livery: FakeBundleServer,
  configure: (common: {
    apiUrl: string;
    publicKeys: Record<string, string>;
    fetch: typeof fetch;
    log: (entry: LogEntry) => void;
    now: () => number;
  }) => HostedConfig | SelfHostedConfig,
): TestRenderServer {
  const log: LogEntry[] = [];
  let clock = 1_000_000;
  const server: RenderServer = createRenderServer(
    configure({
      apiUrl: livery.baseUrl,
      publicKeys: livery.publicKeys,
      fetch: livery.fetch,
      log: (entry) => log.push(entry),
      now: () => clock,
    }),
  );
  const fetchPath = (path: string, init?: RequestInit) =>
    server.fetch(new Request(new URL(path, RENDER_URL), init));
  const handle: TestRenderServer = {
    fetch: fetchPath,
    render(body, key = livery.apiKey) {
      return fetchPath("/v1/render", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(key !== null && { authorization: `Bearer ${key}` }),
        },
        body: JSON.stringify(body),
      });
    },
    log,
    advance(ms) {
      clock += ms;
    },
    close: () => server.close(),
  };
  running.push(handle);
  return handle;
}
