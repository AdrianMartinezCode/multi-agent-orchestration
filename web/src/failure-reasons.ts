// Plain words for why a model failed or was skipped (ADR 0062).
const REASONS: Record<string, string> = {
  rate_limited: "rate limited",
  out_of_credits: "out of credits",
  auth: "key rejected",
  model_not_found: "model not found",
  context_too_large: "prompt too long",
  upstream: "provider error",
  bad_request: "bad request",
  cooling: "cooling down",
  limit: "over its limits",
  no_tools: "cannot call tools",
  context: "window too small",
};

export const reasonText = (reason: string): string =>
  REASONS[reason] ?? reason.replaceAll("_", " ");
