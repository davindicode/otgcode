import { describe, expect, it } from "vitest";
import { elapsed, formatSize, signedInAt, signedInSince } from "./format";

describe("formatSize", () => {
  it("scales through every unit", () => {
    expect(formatSize(0)).toBe("0 B");
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(1536)).toBe("1.5 KB");
    expect(formatSize(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatSize(3 * 1024 ** 3)).toBe("3.0 GB");
  });

  it("switches unit exactly at each boundary", () => {
    expect(formatSize(1023)).toBe("1023 B");
    expect(formatSize(1024)).toBe("1.0 KB");
    expect(formatSize(1024 * 1024 - 1)).toBe("1024.0 KB");
    expect(formatSize(1024 * 1024)).toBe("1.0 MB");
  });

  it("keeps large files in GB rather than running out of units", () => {
    expect(formatSize(1024 ** 4)).toBe("1024.0 GB");
  });
});

describe("elapsed", () => {
  it("drops the unit below it once there is a bigger one", () => {
    expect(elapsed(0)).toBe("0m");
    expect(elapsed(59_000)).toBe("0m");
    expect(elapsed(4 * 60_000)).toBe("4m");
    expect(elapsed(3 * 3600_000 + 12 * 60_000)).toBe("3h 12m");
    expect(elapsed(2 * 86_400_000 + 4 * 3600_000 + 30 * 60_000)).toBe("2d 4h");
  });

  it("reads a clock that is ahead of us as no time at all", () => {
    // A host whose clock is a little fast hands back a session that began in
    // the future; "-1m online" would be the only sign anyone ever saw of it.
    expect(elapsed(-60_000)).toBe("0m");
  });
});

describe("signedInAt", () => {
  it("is the clock time alone, with no elapsed part to overflow a narrow row", () => {
    const at = new Date(2026, 11, 6, 9, 2);
    expect(signedInAt(at.getTime())).not.toMatch(/online|\(/);
    expect(signedInAt(at.getTime())).toMatch(/\d/);
  });
});

describe("signedInSince", () => {
  it("puts the clock time and the elapsed time in one line", () => {
    const at = new Date(2026, 11, 6, 9, 2);
    const line = signedInSince(at.getTime(), at.getTime() + 5 * 60_000);
    expect(line).toMatch(/\(5m online\)$/);
    // The date part is locale-formatted, so this checks it is there at all.
    expect(line).toMatch(/\d/);
    expect(line.startsWith("(")).toBe(false);
  });
});
