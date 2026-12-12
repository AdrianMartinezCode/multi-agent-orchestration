import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { Ids } from "../../ports/ids.ts";

const digest = (s: string) => createHash("sha256").update(s).digest();

/** The real ids: `node:crypto`. Hashing before the comparison makes the lengths equal. */
export const systemIds: Ids = {
  uuid: () => randomUUID(),
  shortId: () => randomUUID().slice(0, 8),
  taskId: () => `t_${randomBytes(4).toString("hex")}`,
  token: () => randomBytes(32).toString("base64url"),
  sameToken: (given, token) =>
    given !== undefined && timingSafeEqual(digest(given), digest(token)),
};
