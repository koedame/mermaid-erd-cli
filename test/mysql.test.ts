import { describe, expect, it } from "vitest";
import { connectErrorMessage } from "../src/introspect/mysql.js";

function driverError(message: string, code?: string): Error {
  return Object.assign(new Error(message), code ? { code } : {});
}

describe("connectErrorMessage", () => {
  it("when the driver refuses the public key retrieval, the message offers TLS first and allowPublicKeyRetrieval last with its risk", () => {
    const message = connectErrorMessage(
      driverError(
        "Server requested authentication using caching_sha2_password",
        "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED",
      ),
    );
    expect(message).toContain("Could not connect to MySQL: Server requested authentication");
    expect(message).toContain("?ssl=%7B%7D");
    expect(message).toContain("allowPublicKeyRetrieval=true");
    expect(message.indexOf("ssl=%7B%7D")).toBeLessThan(message.indexOf("allowPublicKeyRetrieval"));
    expect(message).toMatch(/untrusted network/);
  });

  it("when the connection fails for another reason, the message is only the driver message", () => {
    const message = connectErrorMessage(
      driverError("connect ECONNREFUSED 127.0.0.1:3306", "ECONNREFUSED"),
    );
    expect(message).toBe("Could not connect to MySQL: connect ECONNREFUSED 127.0.0.1:3306");
  });
});
