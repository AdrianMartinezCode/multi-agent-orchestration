// A stand-in OpenAI-compatible server for routing tests and demos (ADR 0062).
// The model id decides what happens:
//   *-429   → 429 with Retry-After: 60
//   *-down  → 503
//   *-bad   → 400 (a malformed request: the chain stops)
//   *-slow  → answers after 3 s
//   else    → 200 with a short text reply naming the model
// GET /stats returns the number of calls per model.
// Run: tsx scripts/fake-openai.ts [port]   (default 7798)
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";

export type FakeOpenAI = {
  url: string;
  calls: Record<string, number>;
  close: () => Promise<void>;
};

type Body = {
  model?: string;
  messages?: { role: string; content: string | null }[];
};

function reply(model: string, body: Body) {
  const last = [...(body.messages ?? [])]
    .reverse()
    .find((m) => m.role === "user");
  // The loop prefixes the sender (`[from human] …`); drop it to echo the question.
  const line = (last?.content ?? "").split("\n").at(-1) ?? "";
  const asked = line.replace(/^\[[^\]]*\]\s*/, "").slice(0, 80);
  return {
    id: `cmpl-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: {
          role: "assistant",
          content: `Answer from ${model}: ${asked}`,
        },
      },
    ],
    usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132 },
  };
}

export function startFakeOpenAI(port = 0): Promise<FakeOpenAI> {
  const calls: Record<string, number> = {};
  const server: Server = createServer((req, res) => {
    const send = (status: number, data: unknown, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(data));
    };
    if (req.method === "GET" && req.url === "/stats") return send(200, calls);
    if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
      return send(404, { error: { message: "not found" } });
    }
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      const body = JSON.parse(raw || "{}") as Body;
      const model = body.model ?? "?";
      calls[model] = (calls[model] ?? 0) + 1;
      if (model.endsWith("-429")) {
        return send(
          429,
          { error: { message: "Rate limit reached, try again in 60s" } },
          { "retry-after": "60" },
        );
      }
      if (model.endsWith("-down")) {
        return send(503, { error: { message: "no healthy upstream" } });
      }
      if (model.endsWith("-bad")) {
        return send(400, { error: { message: "messages: invalid role" } });
      }
      const delay = model.endsWith("-slow") ? 3000 : 0;
      setTimeout(() => send(200, reply(model, body)), delay);
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const p = typeof address === "object" && address ? address.port : port;
      resolve({
        url: `http://127.0.0.1:${p}/v1`,
        calls,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fake = await startFakeOpenAI(Number(process.argv[2] ?? 7798));
  console.log(`fake OpenAI-compatible server on ${fake.url}`);
}
