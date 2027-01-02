// Code shared by agents' agent.ts files (ADR 0085, 0086): read-only looks at
// a repo that a code tool offers its model. Imported modules reload only on
// restart, unlike agent.ts itself.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, isAbsolute, join } from "node:path";

/** The repo folder a tool was given, or a throw the model reads as `error:`. */
export function repoDir(path: unknown): string {
  if (typeof path !== "string" || !isAbsolute(path)) {
    throw new Error(
      "path must be the absolute path of the repo (your working directory)",
    );
  }
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    throw new Error(`${path} is not a folder`);
  }
  return path;
}

const readJson = (file: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** The JavaScript package manager, from the lockfile. */
function packageManager(dir: string): string {
  if (existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(dir, "yarn.lock"))) return "yarn";
  if (existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock")))
    return "bun";
  return "npm";
}

const MAKE_TARGET = /^([a-zA-Z][\w-]*):(?!=)/;
const INSTALL: Record<string, string> = {
  pnpm: "pnpm install --frozen-lockfile",
  yarn: "yarn install --frozen-lockfile",
  bun: "bun install --frozen-lockfile",
  npm: "npm ci",
};

/**
 * The commands a repo declares for installing, testing, checking and
 * building, read from its manifests. Text, one section per manifest.
 */
export function repoCommands(dir: string): string {
  const out: string[] = [];
  const pkg = readJson(join(dir, "package.json"));
  if (pkg) {
    const pm = packageManager(dir);
    const scripts =
      typeof pkg.scripts === "object" && pkg.scripts !== null
        ? Object.entries(pkg.scripts as Record<string, unknown>)
        : [];
    out.push(`package.json (${pm}):`, `- install: ${INSTALL[pm]}`);
    for (const [name, body] of scripts) {
      const run = pm === "npm" && name !== "test" ? "npm run" : pm;
      out.push(`- ${run} ${name}: ${String(body)}`);
    }
  }
  if (existsSync(join(dir, "pyproject.toml"))) {
    const text = readFileSync(join(dir, "pyproject.toml"), "utf8");
    const uv = existsSync(join(dir, "uv.lock"));
    out.push(
      "pyproject.toml:",
      `- test: ${uv ? "uv run pytest" : "python -m pytest"}`,
    );
    if (text.includes("[tool.ruff"))
      out.push("- lint: ruff check (configured)");
    if (text.includes("[tool.mypy")) out.push("- typecheck: mypy (configured)");
  } else if (
    existsSync(join(dir, "pytest.ini")) ||
    existsSync(join(dir, "setup.py"))
  ) {
    out.push("python:", "- test: python -m pytest");
  }
  if (existsSync(join(dir, "Cargo.toml"))) {
    out.push("Cargo.toml:", "- cargo check", "- cargo test", "- cargo build");
  }
  if (existsSync(join(dir, "go.mod"))) {
    out.push(
      "go.mod:",
      "- go build ./...",
      "- go vet ./...",
      "- go test ./...",
    );
  }
  if (existsSync(join(dir, "Makefile"))) {
    const targets = readFileSync(join(dir, "Makefile"), "utf8")
      .split("\n")
      .flatMap((line) => MAKE_TARGET.exec(line)?.[1] ?? [])
      .filter((t) => t !== "PHONY");
    if (targets.length > 0) {
      out.push("Makefile:", ...targets.map((t) => `- make ${t}`));
    }
  }
  const rules = ["CLAUDE.md", "AGENTS.md"].filter((f) =>
    existsSync(join(dir, f)),
  );
  if (rules.length > 0) {
    out.push(`Read ${rules.join(" and ")} too: it may name other commands.`);
  }
  return out.length > 0
    ? out.join("\n")
    : "No package.json, pyproject.toml, Cargo.toml, go.mod or Makefile found.";
}

const KEY_FILES = [
  "README.md",
  "CLAUDE.md",
  "AGENTS.md",
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "Makefile",
  "docs",
];

/** Files under git, or the files two levels down outside a repo. */
function listFiles(dir: string): string[] {
  try {
    return execFileSync("git", ["ls-files"], {
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .filter(Boolean);
  } catch {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.name.startsWith(".")
        ? []
        : e.isDirectory()
          ? readdirSync(join(dir, e.name), { withFileTypes: true })
              .filter((f) => f.isFile())
              .map((f) => `${e.name}/${f.name}`)
          : [e.name],
    );
  }
}

const top = <T>(counts: Map<T, number>, n: number) =>
  [...counts]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, n);

/**
 * A short outline of a repo: its key files, file counts per folder (to
 * `depth` levels) and per extension. Text.
 */
export function repoOutline(dir: string, depth = 2): string {
  const files = listFiles(dir);
  const folders = new Map<string, number>();
  const exts = new Map<string, number>();
  for (const file of files) {
    const parts = file.split("/");
    const folder =
      parts.length > 1
        ? parts.slice(0, Math.min(depth, parts.length - 1)).join("/")
        : ".";
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
    const ext = extname(file) || "(none)";
    exts.set(ext, (exts.get(ext) ?? 0) + 1);
  }
  const keys = KEY_FILES.filter((f) => existsSync(join(dir, f)));
  return [
    `${files.length} files.`,
    `Key files: ${keys.join(", ") || "none"}`,
    "Folders (files):",
    ...top(folders, 40).map(([f, n]) => `- ${f}/ ${n}`),
    `Extensions: ${top(exts, 12)
      .map(([e, n]) => `${e} ${n}`)
      .join(", ")}`,
  ].join("\n");
}
