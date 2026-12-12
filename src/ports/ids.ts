/** Fresh ids and secrets, and the check on a secret, injected where core makes or compares one (ADR 0142). */
export type Ids = {
  /** A random UUID (v4, 36 characters). */
  uuid(): string;
  /** A short thread id: the first 8 characters of a UUID. */
  shortId(): string;
  /** A task id: `t_` and 8 hex characters. */
  taskId(): string;
  /** A fresh secret token: 32 random bytes, base64url. */
  token(): string;
  /** Constant-time comparison of a presented token with the real one. */
  sameToken(given: string | undefined, token: string): boolean;
};
