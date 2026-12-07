// A CommonJS module in TypeScript. commonjs.test.ts compiles it with the tsconfig in
// packages/sdk/README.md; with "module": "node16" instead, TypeScript refuses the import.
import { createLivery } from "liverymail";

export const livery = createLivery({ apiKey: process.env.LIVERY_SEND_KEY! });
