import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Locale code -> README filename (English is the default README.md).
const READMES: Record<string, string> = {
  en: "README.md",
  ja: "README.ja.md",
  zh: "README.zh.md",
  ko: "README.ko.md",
  es: "README.es.md",
  fr: "README.fr.md",
  de: "README.de.md",
  pt: "README.pt.md",
  ru: "README.ru.md",
};

const files = Object.values(READMES);
const read = (f: string) => readFileSync(join(root, f), "utf8");

describe("localized READMEs", () => {
  it("has a README for every viewer locale", () => {
    for (const f of files) expect(existsSync(join(root, f)), f).toBe(true);
  });

  it("starts each README with a toggle linking all nine languages", () => {
    for (const f of files) {
      const firstLine = read(f).split("\n")[0];
      for (const target of files) {
        expect(firstLine.includes(`(./${target})`), `${f} should link ${target}`).toBe(true);
      }
    }
  });

  it("keeps the badges and screenshot in every README (no structural drift)", () => {
    for (const f of files) {
      const text = read(f);
      expect(text, f).toContain("/actions/workflows/ci.yml/badge.svg");
      expect(text, f).toContain("docs/images/hero.png");
      expect(text, f).toContain("# mermaid-erd-cli");
    }
  });

  it("explains how to connect to MySQL 8 without TLS in every README, with TLS first", () => {
    for (const f of files) {
      const text = read(f);
      expect(text, f).toContain("?ssl=%7B%7D");
      expect(text, f).toContain("?allowPublicKeyRetrieval=true");
      expect(text.indexOf("?ssl=%7B%7D"), f).toBeLessThan(
        text.indexOf("?allowPublicKeyRetrieval=true"),
      );
    }
  });

  it("links the rails-mermaid_erd license from every README", () => {
    for (const f of files) {
      expect(read(f), f).toContain("(./assets/LICENSE.rails-mermaid_erd)");
    }
  });

  it("links the GitHub Pages live demo from every README", () => {
    for (const f of files) {
      expect(read(f), f).toContain("https://koedame.github.io/mermaid-erd-cli/");
    }
  });

  it("carries the trademark notice naming the database vendors in every README", () => {
    for (const f of files) {
      const notice = read(f)
        .split("\n")
        .find((line) => line.includes("MERMAID CHART"));
      expect(notice, f).toBeDefined();
      expect(notice, f).toContain("Mermaid Chart Inc.");
      for (const name of ["PostgreSQL", "MySQL", "SQLite", "Docker"])
        expect(notice, `${f}: ${name}`).toContain(name);
    }
  });

  it("warns in every README that the generated HTML, JSON and Mermaid output contain the schema", () => {
    for (const f of files) {
      const warning = read(f)
        .split("\n")
        .find((line) => line.includes("`--format json`") && line.includes("`--format mermaid`"));
      expect(warning, f).toBeDefined();
    }
  });
});
