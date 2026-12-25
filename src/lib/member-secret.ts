import "server-only";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** The key for members' MT5 passwords: a file only this server has, made on first use. */
async function key(): Promise<Buffer> {
  const dir = process.env.DESK_CONFIG ?? join(homedir(), "desk-config");
  const file = join(dir, "members.key");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(file, randomBytes(32).toString("base64"), { flag: "wx", mode: 0o600 }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "EEXIST") throw e;
  });
  const k = Buffer.from(await readFile(file, "utf8"), "base64");
  if (k.length !== 32) throw new Error("The server's key file is damaged.");
  return k;
}

/** AES-256-GCM: base64 of nonce, ciphertext and tag, bound to the user id. Read by worker/desk_worker/members.py only. */
export async function encryptFor(userId: string, text: string): Promise<string> {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", await key(), nonce).setAAD(Buffer.from(userId));
  return Buffer.concat([nonce, c.update(text, "utf8"), c.final(), c.getAuthTag()]).toString("base64");
}
