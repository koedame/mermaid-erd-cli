import { describe, expect, it } from "vitest";
import { requireDriver } from "../src/introspect/driver.js";

describe("requireDriver", () => {
  it("names the package, not the import subpath, when a driver is missing", async () => {
    await expect(requireDriver("missing-driver/promise", "MySQL")).rejects.toThrow(
      /needs the "missing-driver" package[\s\S]*npm install missing-driver$/,
    );
  });
});
