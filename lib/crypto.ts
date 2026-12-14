import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "./env";
const key = () => {
  const raw = env("SESSION_SECRET");
  if (!/^[a-fA-F0-9]{64}$/.test(raw)) throw new Error("SESSION_SECRET must be 64 hex characters");
  return Buffer.from(raw, "hex");
};
export function encrypt(value: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return { ciphertext:ciphertext.toString("base64"), iv:iv.toString("base64"), auth_tag:cipher.getAuthTag().toString("base64") };
}
export function decrypt(row: {ciphertext:string;iv:string;auth_tag:string}) {
  const decipher = createDecipheriv("aes-256-gcm",key(),Buffer.from(row.iv,"base64"));
  decipher.setAuthTag(Buffer.from(row.auth_tag,"base64"));
  return Buffer.concat([decipher.update(Buffer.from(row.ciphertext,"base64")),decipher.final()]).toString("utf8");
}