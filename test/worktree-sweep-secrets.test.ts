import { describe, expect, it } from "vitest";
import {
  scanOutgoing,
  secretIn,
} from "../src/core/worktree/domain/model/push-scan.ts";

// The secrets a push must not carry (docs/plan/worktree-sweep/spec.md).

const open = { isPrivate: false, otherRepos: [] as string[] };

const commit = (added: string[]) => ({
  sha: "c1",
  message: "fix: x",
  paths: ["src/a.ts"],
  added,
});

/** `length` characters of `alphabet`, repeated. */
const take = (alphabet: string, length: number) =>
  alphabet.repeat(Math.ceil(length / alphabet.length)).slice(0, length);
const alnum = (length: number) => take("aB3dE5gH7j", length);
const letters = (length: number) => take("aBcDeFgHiJ", length);
const hex = (length: number) => take("0123456789abcdef", length);
const base64 = (length: number) => take("aB3/dE5+gH", length);

// Every value is built by concatenation, so this file holds no literal secret.
const quoted = (value: string) => ({ value, line: `const x = "${value}";` });
const assigned = (name: string, value: string) => ({
  value,
  line: name + value,
});

describe("a secret in an added line", () => {
  it.each([
    ["a Stripe live secret key", quoted("sk_" + "live_" + alnum(24))],
    ["a Stripe live restricted key", quoted("rk_" + "live_" + alnum(24))],
    ["a Stripe test secret key", quoted("sk_" + "test_" + alnum(24))],
    ["a Stripe webhook secret", quoted("whsec_" + alnum(32))],
    ["a SendGrid key", quoted("SG." + alnum(22) + "." + alnum(43))],
    ["a Google OAuth client secret", quoted("GOCSPX-" + alnum(28))],
    ["a Google access token", quoted("ya29." + alnum(40))],
    [
      "a Slack app token",
      quoted("xapp-" + "1-A1B2C3D4E5-1234567890123-" + hex(64)),
    ],
    [
      "a Slack webhook",
      quoted(
        "https://hooks.slack.com/" +
          "services/T01ABCDEF/B01ABCDEF/" +
          alnum(24),
      ),
    ],
    [
      "a Discord webhook",
      quoted(
        "https://discord.com/api/" + "webhooks/123456789012345678/" + alnum(68),
      ),
    ],
    ["a Hugging Face token", quoted("hf_" + letters(34))],
    ["a PyPI token", quoted("pypi-" + "AgEIcHlwaS5vcmc" + alnum(60))],
    ["a Telegram bot token", quoted("123456789:" + "AA" + alnum(33))],
    ["a DigitalOcean token", quoted("dop_v1_" + hex(64))],
    ["a Shopify token", quoted("shpat_" + hex(32))],
    [
      "an AWS secret access key",
      assigned("aws_secret_access_key = ", base64(40)),
    ],
    ["an Azure account key", assigned("AccountKey=", base64(86) + "==")],
    [
      "a JWT",
      quoted("eyJ" + alnum(20) + "." + ("eyJ" + alnum(30)) + "." + alnum(43)),
    ],
  ])("stops %s without quoting it", (_name, { value, line }) => {
    const reason = scanOutgoing([commit([line])], open);
    expect(reason).toEqual(expect.any(String));
    expect(reason).not.toContain(value);
  });

  it("lets look-alikes through", () => {
    const harmless = commit([
      "task_live_" + alnum(24),
      "the sk_live_ prefix",
      "const hf_model = 1",
      "aws_secret_access_key = process.env.KEY",
      "AWS_SECRET_ACCESS_KEY: ${AWS_SECRET_ACCESS_KEY}",
      "https://hooks.slack.com/services/...",
    ]);
    expect(scanOutgoing([harmless], open)).toBeNull();
  });
});

const sk = "sk-" + "proj-" + alnum(40);
const awsKey = "AKIA" + take("ABCD2345", 16);
const jwt = "eyJ" + alnum(20) + ".eyJ" + alnum(30) + "." + alnum(43);
const telegram = "123456789:" + "AA" + alnum(33);
const password = "S3cretPw";
const pg = "postgres:/" + "/app:";
const follows = (prefix: string, value: string) => ({
  value,
  line: prefix + value,
});

const wrapped = (before: string, value: string, after = "}") => ({
  value,
  line: before + value + after,
});

const stops = (_name: string, { value, line }: ReturnType<typeof follows>) => {
  const reason = scanOutgoing([commit([line])], open);
  expect(reason).toEqual(expect.any(String));
  expect(reason).not.toContain(value);
};

describe("a secret behind a written escape or a shell default", () => {
  it.each([
    ["a key after a written \\n", follows("DEBUG=1\\n", sk)],
    ["a key after a written \\r", follows("DEBUG=1\\r", sk)],
    ["a key after a written \\t", follows("DEBUG=1\\t", sk)],
    ["a key as a ${K:-} default", { value: sk, line: "K=${K:-" + sk + "}" }],
    ["a key as a ${K-} default", { value: sk, line: "K=${K-" + sk + "}" }],
    ["a key as a ${1:-} default", { value: sk, line: "K=${1:-" + sk + "}" }],
    ["a JWT as a ${T:-} default", { value: jwt, line: "${T:-" + jwt + "}" }],
    ["an AWS key after a written \\n", follows("x\\n", awsKey)],
    [
      "a Stripe key after a written \\n",
      follows("x\\n", "sk_" + "live_" + alnum(24)),
    ],
    [
      "a Hugging Face token after a written \\n",
      follows("x\\n", "hf_" + alnum(34)),
    ],
    [
      "a Google access token after a written \\n",
      follows("x\\n", "ya29." + alnum(40)),
    ],
    ["a JWT after a written \\n", follows("x\\n", jwt)],
    ["a Telegram bot token after a written \\n", follows("x\\n", telegram)],
    ["an AWS key after %3D", follows("q=%3D", awsKey)],
    ["a Telegram bot token after %20", follows("a%20", telegram)],
    ["a key after a written \\x22", follows("\\x22", sk)],
    ["a key after a written \\u0022", follows("\\u0022", sk)],
    [
      "an AWS secret key as an exported ${K:-} default",
      {
        value: base64(40),
        line:
          "export AWS_SECRET_ACCESS_KEY=${AWS_SECRET_ACCESS_KEY:-" +
          base64(40) +
          "}",
      },
    ],
    [
      "an AWS secret key as a YAML ${K:-} default",
      {
        value: base64(40),
        line:
          "AWS_SECRET_ACCESS_KEY: ${AWS_SECRET_ACCESS_KEY:-" + base64(40) + "}",
      },
    ],
    [
      "an AWS secret key as a ${K:=} default",
      {
        value: base64(40),
        line:
          "AWS_SECRET_ACCESS_KEY=${AWS_SECRET_ACCESS_KEY:=" + base64(40) + "}",
      },
    ],
    [
      "an AWS secret key as a ${K:-} default under another name",
      wrapped("S3_SECRET: ${AWS_SECRET_ACCESS_KEY:-", base64(40)),
    ],
    [
      "an AWS secret key assigned by : ${K:=}",
      wrapped(': "${AWS_SECRET_ACCESS_KEY:=', base64(40), '}"'),
    ],
    [
      "an AWS secret key as a bare ${K-} default",
      wrapped(': "${AWS_SECRET_ACCESS_KEY-', base64(40), '}"'),
    ],
    [
      "an AWS secret key assigned by : ${K=}",
      wrapped(': "${AWS_SECRET_ACCESS_KEY=', base64(40), '}"'),
    ],
    [
      "an Azure account key as a ${K:-} default",
      wrapped("AccountKey=${AZ_KEY:-", base64(86), "==}"),
    ],
  ])("stops %s without quoting it", stops);

  it("stops another repository's name after a written \\n", () => {
    const target = { isPrivate: false, otherRepos: ["acme-billing"] };
    const reason = scanOutgoing([commit(["a\\nacme-billing"])], target);
    expect(reason).toEqual(expect.any(String));
  });
});

describe("a password in a URL", () => {
  it.each([
    [
      "one in a shell default",
      {
        value: password,
        line: "DATABASE_URL=${DATABASE_URL:-" + pg + password + "@db/app}",
      },
    ],
    [
      "one for a user that is an email address",
      {
        value: "Hunter2pass",
        line: "smtp:/" + "/alerts@acme.com:Hunter2pass" + "@smtp.acme.com:587",
      },
    ],
    [
      "one that starts with a dollar sign",
      { value: "$uperSecret", line: pg + "$uperSecret" + "@db/x" },
    ],
    [
      "a token as the user",
      {
        value: hex(40),
        line: "https:/" + "/" + hex(40) + "@github.com/o/r.git",
      },
    ],
    [
      "a token as the user with an empty password",
      {
        value: hex(40),
        line: "https:/" + "/" + hex(40) + ":@github.com/o/r.git",
      },
    ],
    [
      "a 20-character token as the user",
      wrapped("https:/" + "/", alnum(20), "@github.com/o/r.git"),
    ],
    [
      "a URL glued after a word",
      {
        value: password,
        line: "curl -xhttp:/" + "/u:" + password + "@proxy.corp",
      },
    ],
    [
      "a URL glued after a variable",
      { value: password, line: "${P}:/" + "/u:" + password + "@db" },
    ],
    [
      "one as a ${K:-} default",
      {
        value: password,
        line: pg + "${DB_PASSWORD:-" + password + "}" + "@db/app",
      },
    ],
    [
      "one as a ${K-} default",
      {
        value: password,
        line: pg + "${DB_PASSWORD-" + password + "}" + "@db/app",
      },
    ],
    [
      "one as a ${K:=} default",
      {
        value: password,
        line: pg + "${DB_PASSWORD:=" + password + "}" + "@db/app",
      },
    ],
    [
      "one as a nested shell default",
      {
        value: password,
        line: pg + "${A:-${B:-" + password + "}}" + "@db/app",
      },
    ],
  ])("stops %s without quoting it", stops);

  it.each([
    ["an ssh user", "ssh:/" + "/git" + "@host/x"],
    ["an scp address", "git" + "@github.com:o/r.git"],
    ["a user name", "https:/" + "/john.smith" + "@host/x"],
    [
      "a 19-character user",
      "https:/" + "/" + alnum(19) + "@github.com/o/r.git",
    ],
    [
      "the x-access-token user",
      "https:/" + "/x-access-token" + "@github.com/o/r",
    ],
    [
      "a placeholder token as the user",
      "https:/" + "/YOUR_PERSONAL_ACCESS_TOKEN" + "@github.com/o/r",
    ],
    [
      "a hash as the user at an example host",
      "https:/" + "/" + hex(40) + "@example.com/x",
    ],
    ["a ${token} password", pg + "${token}" + "@db/x"],
    ["a <password> password", pg + "<password>" + "@db/x"],
    ["a *** password", pg + "***" + "@db/x"],
    ["a $DB_PASSWORD password", pg + "$DB_PASSWORD" + "@db/x"],
    [
      "an email user at an example host",
      "smtp:/" + "/alerts@acme.com:pw123456" + "@smtp.example.com:587",
    ],
    [
      "an upper-case example host",
      "https:/" + "/user:pw123456" + "@API.Example.COM/x",
    ],
    [
      "an upper-case loopback look-alike",
      "http:/" + "/LOCALHOST:x" + "@evil.com/",
    ],
    ["an @ in the query", "https:/" + "/user@host:8080/path?to=a@b.com"],
    ["a Python format URL", "{}://{}:{}" + "@{}"],
    [
      "a Python f-string URL",
      'f"{scheme}://{user}:{self.password}' + '@{host}"',
    ],
    [
      "a Ruby interpolated URL",
      '"#{scheme}://#{user}:#{password}' + '@#{host}"',
    ],
    ["a ${a.b} password", pg + "${a.b}" + "@db/x"],
    ["an empty ${K:-} password", pg + "${DB_PASSWORD:-}" + "@db/x"],
    ["an empty ${K-} password", pg + "${DB_PASSWORD-}" + "@db/x"],
    ["a ${A:-$B} password", pg + "${A:-$B}" + "@db/x"],
    ["a ${A:-${B}} password", pg + "${A:-${B}}" + "@db/x"],
    ["a ${A:-${B:-$C}} password", pg + "${A:-${B:-$C}}" + "@db/x"],
    ["a ${A:-<password>} password", pg + "${A:-<password>}" + "@db/x"],
    ["a ${A:-***} password", pg + "${A:-***}" + "@db/x"],
    ["a ${A:-{password}} password", pg + "${A:-{password}}" + "@db/x"],
    ["a user with a digit", "https:/" + "/user1" + "@host/x"],
    ["an all-digit user", "https:/" + "/" + take("1234567890", 24) + "@host/x"],
  ])("lets %s through", (_name, line) => {
    expect(scanOutgoing([commit([line])], open)).toBeNull();
  });
});

describe("words that only look like a key", () => {
  it.each([
    [
      "a task- word after a written \\n",
      "a\\n" + "task-runner-configuration-for-everything",
    ],
    [
      "a task- word as a shell default",
      "${X:-task-runner-configuration-for-everything}",
    ],
    ["a spinner class name", "spinner-sk" + "-cube-grid-animation-delay-long"],
  ])("lets %s through", (_name, line) => {
    expect(scanOutgoing([commit([line])], open)).toBeNull();
  });
});

describe("a secret file by name", () => {
  const line = "DB_PASSWORD=" + "hunter2";
  const scanPath = (path: string) =>
    scanOutgoing([{ ...commit([line]), paths: [path] }], open);

  it.each([
    "config/prod.env",
    "prod.env",
    "deploy/app-prod.env",
    "config/prod.secrets.yaml",
    "gcp.credentials.json",
    "config/.credentials.json",
    ".secrets.yaml",
    ".secrets.json",
  ])("stops %s without quoting it", (path) => {
    const reason = scanPath(path);
    expect(reason).toEqual(expect.any(String));
    expect(reason).not.toContain("hunter2");
  });

  it.each([
    ".env.example",
    "config/prod.env.example",
    "config/example.env",
    "sample.env",
    "docs/env.md",
    "src/vite-env.d.ts",
    "src/config.env.ts",
    "config/example.secrets.yaml",
    "sample.credentials.json",
    "template.secrets.json",
    "dist.secrets.yml",
    "example.credentials.json",
    "config/.example.secrets.yaml",
  ])("lets %s through", (path) => {
    expect(scanPath(path)).toBeNull();
  });
});

describe("a secret in a text or a path", () => {
  const github = "ghp_" + alnum(36);

  it.each([
    ["a GitHub token", "a text", ["ok", "t = " + github], []],
    ["a GitHub token", "a path", [], ["src/a.ts", `notes/${github}.md`]],
    ["a private key", "a text", ["-----BEGIN " + "PRIVATE KEY-----"], []],
  ])("names %s in %s", (kind, _where, texts, paths) => {
    const found = secretIn(texts, paths);
    expect(found).toBe(kind);
  });

  it.each([
    ".env",
    "config/prod.env",
    "keys/id_rsa",
    "certs/server.pem",
    "credentials.json",
  ])("names the secret file %s without quoting it", (path) => {
    const found = secretIn([], [path]);
    expect(found).toContain("secret file");
    expect(found).not.toContain(path);
  });

  it("finds nothing in plain texts and paths", () => {
    expect(secretIn(["see process.env", "the config.key"])).toBeNull();
    expect(secretIn([], ["docs/env.md", ".env.example"])).toBeNull();
  });
});

describe("a very long line", () => {
  const long = (unit: string, head = "") =>
    (head + take(unit, 100_000)).slice(0, 100_000);
  const added = (line: string) => commit([line]);

  it.each([
    ["a@ after a scheme", added(long("a@", "x:/" + "/"))],
    ["letters after a scheme", added(long("a", "x:/" + "/"))],
    ["many scheme separators", added(long(":/" + "/a@"))],
    ["many open shell defaults", added(long("${a-"))],
    ["many :-", added(long(":-"))],
    ["many %3D", added(long("%3D"))],
    ["many written \\n", added(long("\\n"))],
    [
      "a long host with no @",
      added(("https:/" + "/" + take("a", 100_000)).slice(0, 99_999) + "1"),
    ],
    ["a path of many .env", { ...commit([]), paths: [long(".env")] }],
    [
      "open shell defaults in a URL password",
      added(long("${a:-", "x:/" + "/u:")),
    ],
    ["many URLs with an open shell default", added(long(":/" + "/u:${a:-"))],
    ["many open AWS key defaults", added(long("aws_secret_access_key=${a"))],
  ])("scans %s in under a second", (_name, outgoing) => {
    const start = performance.now();
    scanOutgoing([outgoing], open);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
