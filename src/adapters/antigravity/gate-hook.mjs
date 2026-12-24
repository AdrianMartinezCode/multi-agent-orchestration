// agy's PreToolUse hook: `node gate-hook.mjs PORT [deadlineMs]`, the call on
// stdin and the turn token in AGENT_TURN_TOKEN. agy fails open: a hook that
// crashes, times out or prints anything else lets the call run. So this script
// always exits 0 with one verdict, and approves only on the server's word
// (docs/plan/antigravity-cli/spec.md, fail-closed layer 1).

/** Under agy's own 30 s timeout; the argument can only shorten it. */
const DEADLINE_MS = 20_000;

let answered = false;
/** Prints the one verdict; exits once it is all written. */
function print(verdict) {
  if (answered) return;
  answered = true;
  process.stdout.write(JSON.stringify(verdict), () => process.exit(0));
}
const deny = (reason) => print({ decision: "deny", reason });
const failed = (e) => deny(`the gate hook failed: ${e?.message ?? e}`);
process.on("uncaughtException", failed);

async function ask(port) {
  const token = process.env.AGENT_TURN_TOKEN;
  if (!token) return deny("the gate hook has no turn token");
  if (!/^\d+$/.test(port ?? "")) return deny("the gate hook has no port");
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const res = await fetch(`http://127.0.0.1:${port}/gate/antigravity`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: Buffer.concat(chunks),
    // The token goes to our server only.
    redirect: "error",
  });
  if (res.status !== 200) return deny(`the gate answered ${res.status}`);
  const reply = await res.json();
  if (reply?.decision === "auto_approve") {
    return print({ decision: "auto_approve" });
  }
  if (reply?.decision === "deny" && typeof reply.reason === "string") {
    return deny(reply.reason);
  }
  deny("the gate's answer was not understood");
}

const [port, deadline] = process.argv.slice(2);
const ms = Math.min(Number(deadline) || DEADLINE_MS, DEADLINE_MS);
setTimeout(() => deny(`the gate did not answer in ${ms} ms`), ms);
ask(port).catch(failed);
