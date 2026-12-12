export type ToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

/** `parameters` is a JSON Schema object. */
export type ToolSpec = {
  name: string;
  description: string;
  parameters: object;
};
