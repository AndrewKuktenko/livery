/**
 * Writes the Render server's OpenAPI document to apps/render-server/openapi.json, the copy docs
 * link to. Run it after changing packages/contract/src/render-api.ts:
 *
 *   pnpm --filter @livery/render-server openapi
 *
 * test/openapi.test.ts fails while the committed file differs from what the server serves.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRenderServer } from "./app.ts";

const server = createRenderServer({ mode: "hosted", log: () => {} });
const response = await server.fetch(new Request("http://localhost/openapi.json"));
server.close();
const file = join(import.meta.dirname, "..", "openapi.json");
writeFileSync(file, `${JSON.stringify(await response.json(), null, 2)}\n`);
console.log(`Wrote ${file}`);
