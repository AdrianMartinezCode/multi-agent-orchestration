export type ToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Why the model's arguments could not be read; the call fails with it and never runs. */
  invalid?: string;
};

/** `parameters` is a JSON Schema object. */
export type ToolSpec = {
  name: string;
  description: string;
  parameters: object;
};
