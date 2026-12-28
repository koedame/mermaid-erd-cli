import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { get } from "node:http";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const here = fileURLToPath(new URL(".", import.meta.url));
const cli = join(here, "..", "src", "cli.ts");
const tsxLoader = join(here, "..", "node_modules", "tsx", "dist", "loader.mjs");

let dir: string;
let dbPath: string;

// Run the CLI from TypeScript source via tsx so the test doesn't depend on a
// prior build step.
function mermaidErd(args: string[]) {
  return run("node", ["--import", "tsx", cli, ...args], { maxBuffer: 64 * 1024 * 1024 });
}

// Ask the OS for a free TCP port, then release it so the CLI can claim it.
// There is an unavoidable TOCTOU window between releasing the probe and the CLI
// re-binding; on a busy host another process could grab the port first. We use
// it only where the test is about the `--port` value itself; other serve tests
// omit --port and read the port the CLI reports.
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

// Spawn the long-lived `--serve` CLI and resolve once it reports its URL.
// `mermaidErd` waits for the process to exit, which never happens while serving.
// `stderr` is the output captured up to the URL line (includes any warning).
function spawnServe(
  args: string[],
): Promise<{ port: number; child: ChildProcess; stderr: string }> {
  const child = spawn("node", ["--import", "tsx", cli, ...args]);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("server did not start within 15s"));
    }, 15_000);
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
      const match = stderr.match(/Serving ERD at (\S+)/);
      if (match) {
        clearTimeout(timer);
        const port = Number(new URL(match[1]).port);
        resolve({ port, child, stderr });
      }
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (code ${code}): ${stderr}`));
    });
  });
}

// Terminate a served CLI and wait for it to exit so the port is freed before
// the next test runs.
function stopServe(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill();
  });
}

function httpGet(
  port: number,
  hostHeader?: string,
): Promise<{ status?: number; body: string; contentType?: string; nosniff?: string }> {
  return new Promise((resolve, reject) => {
    get(
      {
        host: "127.0.0.1",
        port,
        path: "/",
        headers: hostHeader === undefined ? undefined : { Host: hostHeader },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            body,
            contentType: res.headers["content-type"],
            nosniff: res.headers["x-content-type-options"],
          }),
        );
      },
    ).on("error", reject);
  });
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "merd-cli-"));
  dbPath = join(dir, "sample.sqlite3");
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE users (id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(id), email TEXT NOT NULL);
  `);
  db.close();
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("--config", () => {
  const schema = () => {
    const file = join(dir, "config-schema.sql");
    writeFileSync(file, "CREATE TABLE secret_hr(id int primary key);CREATE TABLE a(id int);");
    return file;
  };

  it("fails when the named config file does not exist", async () => {
    await expect(
      mermaidErd([
        "--schema",
        schema(),
        "--format",
        "mermaid",
        "--config",
        join(dir, "nonexistent.yml"),
      ]),
    ).rejects.toMatchObject({ stderr: expect.stringContaining("cannot read config file") });
  });

  it("applies the named config file when it is readable", async () => {
    const config = join(dir, "hide-secret.yml");
    writeFileSync(config, 'ignore_tables:\n  - "^secret_"\n');
    const { stdout } = await mermaidErd([
      "--schema",
      schema(),
      "--format",
      "mermaid",
      "--config",
      config,
    ]);
    expect(stdout).not.toContain("secret_hr");
    expect(stdout).toContain("a");
  });
});

describe("warnings on stderr", () => {
  it("prints control characters from the input as visible escapes", async () => {
    const file = join(dir, "control-chars.rb");
    writeFileSync(
      file,
      'ActiveRecord::Schema[7.1].define do\n  add_foreign_key "\\u{1b}]52;x\\u{9b}", "y\\n::error::z"\nend\n',
    );
    const { stderr } = await mermaidErd(["--schema", file, "--format", "mermaid"]);
    expect(stderr).toContain("\\u{1b}]52;x\\u{9b}");
    expect(stderr).toContain("y\\u{a}::error::z");
    expect(stderr).not.toMatch(/[^\P{Cc}\n]/u);
  });
});

describe("CLI output", () => {
  it("streams Mermaid text to stdout by default for --format mermaid", async () => {
    const { stdout } = await mermaidErd(["--db", dbPath, "--format", "mermaid"]);
    expect(stdout.startsWith("erDiagram")).toBe(true);
    expect(stdout).toContain('"teams" ||--o{ "users"');
  });

  it("keeps stdout free of log noise so it pipes cleanly", async () => {
    const { stdout, stderr } = await mermaidErd(["--db", dbPath, "--format", "mermaid"]);
    expect(stdout).not.toMatch(/tables, .*relations/);
    expect(stderr).toContain("tables");
  });

  it("emits parseable JSON for --format json", async () => {
    const { stdout } = await mermaidErd(["--db", dbPath, "--format", "json"]);
    const data = JSON.parse(stdout);
    expect(data.Models.map((m: { TableName: string }) => m.TableName).sort()).toEqual([
      "teams",
      "users",
    ]);
  });

  it("writes the HTML viewer to stdout when --out is '-'", async () => {
    const { stdout } = await mermaidErd(["--db", dbPath, "--format", "html", "--out", "-"]);
    expect(stdout).toContain("window.SCHEMA_DATA=");
    expect(stdout.length).toBeGreaterThan(1_000_000);
  });

  it("writes a file when --out is a path", async () => {
    const out = join(dir, "out", "erd.html");
    await mermaidErd(["--db", dbPath, "--out", out]);
    expect(existsSync(out)).toBe(true);
    expect(await readFile(out, "utf8")).toContain("window.SCHEMA_DATA=");
  });

  it("leaves the file behind a symbolic link at --out untouched", async () => {
    const target = join(dir, "link-target.txt");
    writeFileSync(target, "keep me\n");
    const out = join(dir, "linked.html");
    symlinkSync(target, out);
    await expect(mermaidErd(["--db", dbPath, "--out", out])).rejects.toMatchObject({
      stderr: expect.stringContaining("is a symbolic link"),
    });
    expect(await readFile(target, "utf8")).toBe("keep me\n");
  });

  it("leaves a directory behind a symbolic link under the current directory untouched", async () => {
    const work = mkdtempSync(join(tmpdir(), "merd-cwd-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "merd-elsewhere-"));
    try {
      writeFileSync(join(elsewhere, "index.html"), "keep me\n");
      symlinkSync(elsewhere, join(work, "erd"));
      await expect(
        // `--import tsx` resolves from the working directory, so name the loader by path.
        run("node", ["--import", pathToFileURL(tsxLoader).href, cli, "--db", dbPath], {
          cwd: work,
        }),
      ).rejects.toMatchObject({ stderr: expect.stringContaining("is a symbolic link") });
      expect(await readFile(join(elsewhere, "index.html"), "utf8")).toBe("keep me\n");

      symlinkSync(elsewhere, join(work, "..x"));
      await expect(
        run(
          "node",
          [
            "--import",
            pathToFileURL(tsxLoader).href,
            cli,
            "--db",
            dbPath,
            "--out",
            "..x/index.html",
          ],
          { cwd: work },
        ),
      ).rejects.toMatchObject({ stderr: expect.stringContaining("is a symbolic link") });
      expect(await readFile(join(elsewhere, "index.html"), "utf8")).toBe("keep me\n");
    } finally {
      rmSync(work, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("treats an absolute --out spelled through a link to the current directory as under it", async () => {
    const base = mkdtempSync(join(tmpdir(), "merd-base-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "merd-elsewhere-"));
    try {
      const work = join(base, "work");
      mkdirSync(work);
      // The same directory under another name, as a shell's $PWD is after `cd` through a link
      // (or /tmp on macOS, which is /private/tmp).
      symlinkSync(work, join(base, "alias"));
      writeFileSync(join(elsewhere, "index.html"), "keep me\n");
      symlinkSync(elsewhere, join(work, "erd"));
      await expect(
        run(
          "node",
          [
            "--import",
            pathToFileURL(tsxLoader).href,
            cli,
            "--db",
            dbPath,
            "--out",
            join(base, "alias", "erd", "index.html"),
          ],
          { cwd: work },
        ),
      ).rejects.toMatchObject({ stderr: expect.stringContaining("is a symbolic link") });
      expect(await readFile(join(elsewhere, "index.html"), "utf8")).toBe("keep me\n");
    } finally {
      rmSync(base, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("treats an absolute --out reached through an outside link into a directory below the current one as below it", async () => {
    const base = mkdtempSync(join(tmpdir(), "merd-base-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "merd-elsewhere-"));
    try {
      const work = join(base, "work");
      mkdirSync(join(work, "docs"), { recursive: true });
      writeFileSync(join(elsewhere, "index.html"), "keep me\n");
      symlinkSync(elsewhere, join(work, "docs", "erd"));
      const callersLinkToDocs = join(base, "docs-link");
      const callersLinkToErd = join(base, "erd-link");
      symlinkSync(join(work, "docs"), callersLinkToDocs);
      symlinkSync(join(work, "docs", "erd"), callersLinkToErd);
      const loader = pathToFileURL(tsxLoader).href;
      for (const out of [
        join(callersLinkToDocs, "erd", "index.html"),
        join(callersLinkToErd, "index.html"),
      ]) {
        await expect(
          run("node", ["--import", loader, cli, "--db", dbPath, "--out", out], { cwd: work }),
        ).rejects.toMatchObject({ stderr: expect.stringContaining("is a symbolic link") });
      }
      expect(await readFile(join(elsewhere, "index.html"), "utf8")).toBe("keep me\n");
    } finally {
      rmSync(base, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("follows a symbolic link in a directory outside the current directory", async () => {
    const real = mkdtempSync(join(tmpdir(), "merd-real-"));
    const link = join(dir, "outside-link");
    try {
      symlinkSync(real, link);
      await mermaidErd(["--db", dbPath, "--out", join(link, "erd.html")]);
      expect(await readFile(join(real, "erd.html"), "utf8")).toContain("window.SCHEMA_DATA=");
    } finally {
      rmSync(real, { recursive: true, force: true });
    }
  });

  it("replaces an existing regular file at --out", async () => {
    const out = join(dir, "existing.html");
    writeFileSync(out, "old");
    await mermaidErd(["--db", dbPath, "--out", out]);
    expect(await readFile(out, "utf8")).toContain("window.SCHEMA_DATA=");
  });

  it("accepts mmd as an alias for mermaid", async () => {
    const { stdout } = await mermaidErd(["--db", dbPath, "--format", "mmd"]);
    expect(stdout.startsWith("erDiagram")).toBe(true);
  });
});

describe("CLI --db error messages", () => {
  it("leaves the credentials of an unrecognised --db URL out of stderr", async () => {
    const failure = await mermaidErd(["--db", "postgre://user:S3CRETpass@host/db"]).catch(
      (err) => err as { stderr: string },
    );
    expect(failure.stderr).toContain("Could not detect database type");
    expect(failure.stderr).not.toContain("S3CRETpass");
  });
});

describe("CLI --serve", () => {
  it("serves the HTML viewer as text/html on the port given by --port", async () => {
    const port = await freePort();
    const { child, stderr } = await spawnServe(["--db", dbPath, "--serve", "--port", String(port)]);
    try {
      const { body, contentType } = await httpGet(port);
      expect(body).toContain("window.SCHEMA_DATA=");
      expect(contentType).toBe("text/html; charset=utf-8");
      // Loopback bind: advertised as localhost, no exposure warning.
      expect(stderr).toContain(`http://localhost:${port}/`);
      expect(stderr).not.toContain("warning:");
    } finally {
      await stopServe(child);
    }
  }, 20_000);

  it("starts on an OS-assigned port that it actually serves when --port is omitted", async () => {
    const { port, child } = await spawnServe(["--db", dbPath, "--serve"]);
    try {
      expect(port).toBeGreaterThan(0);
      expect(port).toBeLessThanOrEqual(65535);
      const { body } = await httpGet(port);
      expect(body).toContain("window.SCHEMA_DATA=");
    } finally {
      await stopServe(child);
    }
  }, 20_000);

  it("warns and binds every interface when --host is 0.0.0.0, staying reachable via localhost", async () => {
    const { port, child, stderr } = await spawnServe([
      "--db",
      dbPath,
      "--serve",
      "--host",
      "0.0.0.0",
    ]);
    try {
      expect(stderr).toContain("reachable from other machines on the network");
      expect(stderr).toContain(`http://localhost:${port}/`);
      const { body } = await httpGet(port);
      expect(body).toContain("window.SCHEMA_DATA=");
    } finally {
      await stopServe(child);
    }
  }, 20_000);

  it("serves with X-Content-Type-Options: nosniff", async () => {
    const { port, child } = await spawnServe(["--db", dbPath, "--serve"]);
    try {
      expect((await httpGet(port)).nosniff).toBe("nosniff");
    } finally {
      await stopServe(child);
    }
  }, 20_000);

  it.each([
    ["localhost", (p: number) => `localhost:${p}`],
    ["127.0.0.1", (p: number) => `127.0.0.1:${p}`],
    ["[::1]", (p: number) => `[::1]:${p}`],
    ["localhost without a port", () => "localhost"],
  ])(
    "answers 200 to a Host of %s",
    async (_name, hostFor) => {
      const { port, child } = await spawnServe(["--db", dbPath, "--serve"]);
      try {
        const res = await httpGet(port, hostFor(port));
        expect(res.status).toBe(200);
        expect(res.body).toContain("window.SCHEMA_DATA=");
      } finally {
        await stopServe(child);
      }
    },
    20_000,
  );

  it.each([
    ["a domain name (DNS rebinding)", (p: number) => `attacker.example:${p}`],
    [
      "a domain name that only starts with localhost",
      (p: number) => `localhost.attacker.example:${p}`,
    ],
    ["a domain name with userinfo-looking text", (p: number) => `localhost:${p}@attacker.example`],
    ["an IP address the server was not told to bind", (p: number) => `192.0.2.1:${p}`],
  ])(
    "answers 403 without the schema to a Host of %s when bound to loopback",
    async (_name, hostFor) => {
      const { port, child } = await spawnServe(["--db", dbPath, "--serve"]);
      try {
        const res = await httpGet(port, hostFor(port));
        expect(res.status).toBe(403);
        expect(res.body).not.toContain("SCHEMA_DATA");
      } finally {
        await stopServe(child);
      }
    },
    20_000,
  );

  it("answers 403 to a request with no Host header", async () => {
    const { port, child } = await spawnServe(["--db", dbPath, "--serve"]);
    try {
      const res = await new Promise<string>((resolve, reject) => {
        const socket = connect(port, "127.0.0.1", () => socket.write("GET / HTTP/1.0\r\n\r\n"));
        let raw = "";
        socket.on("data", (c) => {
          raw += c;
        });
        socket.on("close", () => resolve(raw));
        socket.on("error", reject);
      });
      expect(res.startsWith("HTTP/1.1 403")).toBe(true);
    } finally {
      await stopServe(child);
    }
  }, 20_000);

  it("lets a request through by IP address, but not by domain name, when bound to 0.0.0.0", async () => {
    const { port, child } = await spawnServe(["--db", dbPath, "--serve", "--host", "0.0.0.0"]);
    try {
      expect((await httpGet(port, `192.0.2.1:${port}`)).status).toBe(200);
      expect((await httpGet(port, `[2001:db8::1]:${port}`)).status).toBe(200);
      expect((await httpGet(port, `attacker.example:${port}`)).status).toBe(403);
    } finally {
      await stopServe(child);
    }
  }, 20_000);

  it("exits with an error when the --port is already in use", async () => {
    const port = await freePort();
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(port, "127.0.0.1", resolve));
    try {
      await expect(
        mermaidErd(["--db", dbPath, "--serve", "--port", String(port)]),
      ).rejects.toMatchObject({
        stderr: expect.stringContaining(`port ${port} is already in use`),
      });
    } finally {
      blocker.close();
    }
  });

  it("rejects an out-of-range --port before starting", async () => {
    await expect(mermaidErd(["--db", dbPath, "--serve", "--port", "99999"])).rejects.toMatchObject({
      stderr: expect.stringContaining('invalid --port "99999"'),
    });
  });

  // `--port -1` is rejected one layer earlier by parseArgs (a leading "-" looks
  // like an option), so negative values never reach this validator.
  it.each(["abc", "0x50", "1e3", "3000.5", ""])(
    "rejects the malformed --port %j before starting",
    async (bad) => {
      await expect(mermaidErd(["--db", dbPath, "--serve", "--port", bad])).rejects.toMatchObject({
        stderr: expect.stringContaining("invalid --port"),
      });
    },
  );

  it("warns that --port has no effect without --serve", async () => {
    const { stderr } = await mermaidErd(["--db", dbPath, "--format", "mermaid", "--port", "3000"]);
    expect(stderr).toContain("--port and --host only take effect with --serve");
  });
});

describe("--schema with a foreign key to a missing table", () => {
  it("prints one warning", async () => {
    const file = join(dir, "missing-target.sql");
    writeFileSync(file, "CREATE TABLE a (x int REFERENCES gone(id));");
    const { stderr } = await mermaidErd(["--schema", file, "--format", "mermaid"]);
    expect(stderr.match(/^warning: /gm)).toHaveLength(1);
  });
});

describe("--schema encodings", () => {
  const sql = "\ufeffCREATE TABLE [dbo].[Users] ([Id] int NOT NULL PRIMARY KEY)\r\nGO\r\n";

  it.each([
    ["UTF-8 with a BOM", () => Buffer.from(sql, "utf8")],
    ["UTF-16 LE", () => Buffer.from(sql, "utf16le")],
    ["UTF-16 BE", () => Buffer.from(sql, "utf16le").swap16()],
  ])("reads a SQL file saved as %s", async (name, encode) => {
    const file = join(dir, `${name.replaceAll(" ", "-")}.sql`);
    writeFileSync(file, encode());
    const { stderr, stdout } = await mermaidErd(["--schema", file, "--format", "mermaid"]);
    expect(stderr).toContain("1 tables");
    expect(stdout).toContain('"Users"');
  });
});
