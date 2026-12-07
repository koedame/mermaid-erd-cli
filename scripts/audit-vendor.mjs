#!/usr/bin/env node
// Checks the Mermaid and Vue bundles copied into assets/vendor/ against what npm
// publishes, then against the npm advisory database. They are files, not npm
// dependencies, so `npm audit` on this package's lock file and Dependabot never
// see them.
//
//   node scripts/audit-vendor.mjs
//
// scripts/licenses/bundles.json names, for each bundle, the version and the file
// of the npm package it is a copy of (`upstream`). This script fetches each of
// those packages with `npm pack` (npm checks the tarball against the registry's
// integrity hash) and fails unless the vendored file is byte-for-byte that file,
// so the audit is about what is shipped and CHECKSUMS.txt cannot be rewritten to
// match a file that npm never published. Then the versions are written into a
// throw-away package.json, resolved to a lock file without installing anything,
// and audited. Unlike the rest of the repository this fails from moderate up,
// not only high: this code is copied into every generated HTML file. Needs
// network.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const vendor = path.join(root, "assets/vendor");
const config = JSON.parse(
  fs.readFileSync(path.join(root, "scripts/licenses/bundles.json"), "utf8"),
);
const names = ["mermaid", "vue"];

const work = fs.mkdtempSync(path.join(os.tmpdir(), "audit-vendor-"));
try {
  let differs = false;
  for (const name of names) {
    const { version, file, upstream } = config[name];
    const unpacked = path.join(work, name);
    fs.mkdirSync(unpacked);
    const tarball = execFileSync(
      "npm",
      [
        "pack",
        `${name}@${version}`,
        "--silent",
        "--ignore-scripts",
        "--pack-destination",
        unpacked,
      ],
      { cwd: work, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    )
      .trim()
      .split("\n")
      .pop();
    execFileSync("tar", ["-xzf", path.join(unpacked, tarball), "-C", unpacked], {
      stdio: "inherit",
    });
    const published = fs.readFileSync(path.join(unpacked, "package", upstream));
    if (!published.equals(fs.readFileSync(path.join(vendor, file)))) {
      console.error(
        `${file} is not the ${upstream} of ${name}@${version}, the package scripts/licenses/bundles.json names`,
      );
      differs = true;
    }
  }
  if (differs) process.exit(1);

  const dependencies = Object.fromEntries(names.map((name) => [name, config[name].version]));
  fs.writeFileSync(
    path.join(work, "package.json"),
    JSON.stringify({ name: "audit-vendor", version: "0.0.0", private: true, dependencies }),
  );
  const npm = (args) => execFileSync("npm", args, { cwd: work, stdio: "inherit" });
  npm(["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"]);
  console.log(`Auditing ${names.map((n) => `${n}@${config[n].version}`).join(" and ")}`);
  npm(["audit", "--audit-level=moderate"]);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
