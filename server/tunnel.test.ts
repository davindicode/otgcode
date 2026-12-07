import { describe, expect, it } from "vitest";
import { tunnelPrivacyWarning } from "./tunnel";

const admin = { role: "admin" };
const user = { role: "user" };

describe("tunnelPrivacyWarning", () => {
  it("names the user whose shell the URL exposes", () => {
    expect(tunnelPrivacyWarning("ada", [admin])).toContain('as "ada"');
  });

  it("tells the reader to keep the URL private", () => {
    expect(tunnelPrivacyWarning("ada", [admin])).toContain("Keep this URL private");
    expect(tunnelPrivacyWarning("ada", [admin, user])).toContain("Keep this URL private");
  });

  it("says how many accounts can reach it, and how many of them are admins", () => {
    // There is no zero case: the server will not listen without an account,
    // and the only way to make the first one is from a shell on the machine.
    expect(tunnelPrivacyWarning("ada", [admin])).toMatch(/One account can sign in, the admin/);
    expect(tunnelPrivacyWarning("ada", [admin, user])).toMatch(/2 accounts can sign in, of which 1 is an admin/);
    expect(tunnelPrivacyWarning("ada", [admin, admin, user])).toMatch(/3 accounts can sign in, of which 2 are admins/);
  });

  it("says every account reaches the shell, not only an admin", () => {
    // Every account runs as the same OS user, so "user" must not read as
    // restricted. DOCS.md argues it; here the subject is just "any account".
    for (const users of [[admin], [admin, user], [admin, user, user]]) {
      expect(tunnelPrivacyWarning("ada", users)).toMatch(/Any account signs in to a terminal/);
    }
  });
});
