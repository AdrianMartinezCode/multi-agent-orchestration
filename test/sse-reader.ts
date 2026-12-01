// Reads Server-Sent Events from a fetch response body in tests.

export type Sse = { event: string; data: Record<string, unknown> };

/** Reads SSE messages from a response body until `stop` matches one. */
export async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  stop: (m: Sse) => boolean,
): Promise<Sse[]> {
  const decoder = new TextDecoder();
  const seen: Sse[] = [];
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return seen;
    buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
      const event = block.match(/^event: (.*)$/m)?.[1];
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (!event || !data) continue; // comments: connected, ping
      const m = { event, data: JSON.parse(data) };
      seen.push(m);
      if (stop(m)) return seen;
    }
  }
}
