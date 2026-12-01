import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** A fresh secret token: 32 random bytes, base64url. */
export const newToken = () => randomBytes(32).toString("base64url");

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time comparison; hashing first makes the lengths equal. */
export function sameToken(given: string | undefined, token: string): boolean {
  return given !== undefined && timingSafeEqual(digest(given), digest(token));
}
