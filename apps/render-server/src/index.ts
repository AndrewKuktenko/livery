/**
 * The Render server: the liverymail SDK's `render()` behind `POST /v1/render`, for platforms
 * that don't run Node. Livery hosts it (`mode: "hosted"`), and the same image runs next to a
 * customer's app (`mode: "self-hosted"`), so recipient data stays on their network.
 */
export { createRenderServer } from "./app.ts";
export type {
  AccessLogEntry,
  HostedConfig,
  LogEntry,
  PollFailedEntry,
  RenderServer,
  RenderServerConfig,
  SelfHostedConfig,
} from "./app.ts";
