/**
 * Encryption at rest for Provider connections' secrets (docs/adr/0051): AES-256-GCM under
 * `LIVERY_SECRETS_KEY`, a keyring of `<key id>:<32 bytes, base64>` entries separated by commas.
 * The first key seals; every key in the ring opens. Rotating is: put a new key first, deploy, run
 * `reseal-secrets` (resealSecrets below), then drop the old key (docs/runbook.md).
 *
 * An envelope is `v1.<key id>.<iv>.<ciphertext>.<tag>` (base64url), and its additional data is
 * the row it belongs to, so a sealed secret copied onto another connection won't open.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { withAccount, withWorkspace, type Database } from "./db/client.ts";
import { providerConnections, workspaces } from "./db/schema.ts";

export interface Secrets {
  /** The key that seals. */
  readonly currentKeyId: string;
  seal(plaintext: string, boundTo: string): string;
  /** Throws for an envelope sealed for another row, or with a key no longer in the ring. */
  open(envelope: string, boundTo: string): string;
  /** The key ID an envelope was sealed with. */
  keyIdOf(envelope: string): string | undefined;
}

const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;

/** Parses a keyring; throws, naming the problem (never a key), when it isn't one. */
export function secretsFromKeyring(keyring: string): Secrets {
  const keys = new Map<string, Buffer>();
  const entries = keyring
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries) {
    const separator = entry.indexOf(":");
    const id = entry.slice(0, separator);
    const key = Buffer.from(entry.slice(separator + 1), "base64");
    if (separator < 1 || !KEY_ID.test(id)) {
      throw new Error("LIVERY_SECRETS_KEY entries are <key id>:<base64 key>, comma-separated");
    }
    if (key.length !== 32) throw new Error(`LIVERY_SECRETS_KEY "${id}" isn't 32 bytes of base64`);
    if (keys.has(id)) throw new Error(`LIVERY_SECRETS_KEY names "${id}" twice`);
    keys.set(id, key);
  }
  const [current] = keys.keys();
  if (current === undefined) throw new Error("LIVERY_SECRETS_KEY is empty");

  return {
    currentKeyId: current,
    seal(plaintext, boundTo) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", keys.get(current)!, iv);
      cipher.setAAD(Buffer.from(boundTo));
      const sealed = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const parts = [iv, sealed, cipher.getAuthTag()].map((part) => part.toString("base64url"));
      return ["v1", current, ...parts].join(".");
    },
    open(envelope, boundTo) {
      const [version, id, iv, sealed, tag] = envelope.split(".");
      const key = id === undefined ? undefined : keys.get(id);
      if (version !== "v1" || !key || !iv || sealed === undefined || !tag) {
        throw new Error(`This secret was sealed with a key that isn't in LIVERY_SECRETS_KEY`);
      }
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
      decipher.setAAD(Buffer.from(boundTo));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(sealed, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    },
    keyIdOf(envelope) {
      return envelope.split(".")[1];
    },
  };
}

/**
 * What `main.ts` seals with. Without `LIVERY_SECRETS_KEY`, production has none, so Provider
 * connections are refused (503 `secrets_unavailable`) rather than stored in the clear;
 * development gets a throwaway key, so its in-memory connections end with the process.
 */
export function secretsFromEnv(
  env: Record<string, string | undefined>,
  { production }: { production: boolean },
): Secrets | undefined {
  const keyring = env.LIVERY_SECRETS_KEY;
  if (keyring) return secretsFromKeyring(keyring);
  if (production) return undefined;
  return secretsFromKeyring(`dev:${randomBytes(32).toString("base64")}`);
}

/**
 * Re-seals every Provider connection of each Account given, its Workspaces' included, with the
 * current key: the step of a key rotation after the new key is first (docs/runbook.md). Each
 * envelope is opened with whichever key sealed it, so the ring must still hold the old key.
 */
export async function resealSecrets(
  deps: { db: Database; secrets: Secrets },
  accountIds: readonly string[],
): Promise<{ resealed: number; current: number }> {
  let resealed = 0;
  let current = 0;
  const reseal = async (row: { id: string; secrets: string }) => {
    if (deps.secrets.keyIdOf(row.secrets) === deps.secrets.currentKeyId) {
      current++;
      return undefined;
    }
    resealed++;
    return deps.secrets.seal(deps.secrets.open(row.secrets, row.id), row.id);
  };
  for (const accountId of accountIds) {
    const workspaceIds = await withAccount(deps.db, accountId, async (tx) => {
      const [own] = await tx
        .select({ id: providerConnections.id, secrets: providerConnections.secrets })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.accountId, accountId),
            isNull(providerConnections.workspaceId),
          ),
        );
      const sealed = own && (await reseal(own));
      if (own && sealed) {
        await tx
          .update(providerConnections)
          .set({ secrets: sealed })
          .where(eq(providerConnections.id, own.id));
      }
      const rows = await tx
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.accountId, accountId));
      return rows.map((row) => row.id);
    });
    for (const workspaceId of workspaceIds) {
      await withWorkspace(deps.db, workspaceId, async (tx) => {
        const [row] = await tx
          .select({ id: providerConnections.id, secrets: providerConnections.secrets })
          .from(providerConnections)
          .where(eq(providerConnections.workspaceId, workspaceId));
        const sealed = row && (await reseal(row));
        if (row && sealed) {
          await tx
            .update(providerConnections)
            .set({ secrets: sealed })
            .where(eq(providerConnections.id, row.id));
        }
      });
    }
  }
  return { resealed, current };
}
