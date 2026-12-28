import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
const runtime = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));

describe("Dockerfile runtime stage", () => {
  it("copies LICENSE to /app/LICENSE", () => {
    expect(runtime).toMatch(/^COPY (--from=\S+ )?\S*LICENSE \/app\/LICENSE$/m);
  });

  it("copies assets/, which holds the rails-mermaid_erd license, to /app/assets", () => {
    expect(runtime).toMatch(/^COPY --from=build \/app\/assets \/app\/assets$/m);
  });

  it("labels the image with its license and source", () => {
    expect(runtime).toContain('org.opencontainers.image.licenses="MIT"');
    expect(runtime).toContain(
      'org.opencontainers.image.source="https://github.com/koedame/mermaid-erd-cli"',
    );
  });
});

describe("README Docker section", () => {
  const langs = ["", ".de", ".es", ".fr", ".ja", ".ko", ".pt", ".ru", ".zh"];
  for (const lang of langs) {
    const file = `README${lang}.md`;
    it(`${file} points to the license texts and source of the image's Debian packages`, () => {
      const readme = readFileSync(join(root, file), "utf8");
      const docker = readme.slice(readme.indexOf("\n## Docker\n"));
      expect(docker).toContain("gcr.io/distroless/nodejs22-debian12");
      expect(docker).toContain("/usr/share/doc/");
      expect(docker).toContain("/nodejs/LICENSE");
      expect(docker).toContain("https://sources.debian.org/");
      expect(docker).toContain("https://snapshot.debian.org/");
      expect(docker).toContain("/var/lib/dpkg/status.d/");
    });
  }
});
