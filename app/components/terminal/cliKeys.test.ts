import { describe, expect, it } from "vitest";
import { CLI_VENDORS, CODE_COMMON_KEYS, CODE_NAV_KEYS, ctrl, GIT_PAGER_KEYS } from "./cliKeys";

const all = CLI_VENDORS.flatMap((v) => v.keys).concat(CODE_COMMON_KEYS);

describe("ctrl", () => {
  it("maps a letter to its control code", () => {
    expect(ctrl("a")).toBe("\x01");
    expect(ctrl("x")).toBe("\x18");
    expect(ctrl("z")).toBe("\x1a");
  });

  it("does not care about case, since the label is upper and the code is not", () => {
    expect(ctrl("K")).toBe(ctrl("k"));
  });

  it("covers the punctuation that has a control code", () => {
    expect(ctrl("_")).toBe("\x1f");
    expect(ctrl("]")).toBe("\x1d");
  });
});

describe("CLI key sets", () => {
  it("sends a control code or an escape sequence, never a literal label", () => {
    for (const key of all) {
      // Every one of these is a control sequence: nothing in a vendor set is
      // meant to type a printable word into the prompt.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point of the assertion
      expect(key.key, key.label).toMatch(/^[\x00-\x1f\x7f]/);
    }
  });

  it("puts the leader first in a chord, so the CLI reads it as a prefix", () => {
    const chords = all.filter((k) => k.label.startsWith("Ctrl+X "));
    // Both Claude Code and opencode use ctrl+x for this.
    expect(chords.length).toBeGreaterThan(0);
    for (const key of chords) {
      expect(key.key.startsWith("\x18"), key.label).toBe(true);
      expect(key.key.length, key.label).toBe(2);
    }
  });

  it("toggles the opencode sidebar, which is the leader then b", () => {
    const opencode = CLI_VENDORS.find((v) => v.name === "opencode");
    expect(opencode?.keys.find((k) => k.title.includes("sidebar"))?.key).toBe("\x18b");
  });

  it("spells Ctrl out, the way every other button in the row does", () => {
    // A chord used to read "⌃X B" to keep the chip narrow, beside buttons
    // labelled Ctrl+C and Alt+T — two spellings of the same key in one row,
    // and the macOS glyph means nothing to a phone.
    for (const key of all) expect(key.label, key.label).not.toMatch(/[⌃⌥⇧⌘]/);
  });

  it("gives every key in a set its own label, so no button is a duplicate", () => {
    for (const vendor of CLI_VENDORS) {
      const labels = [...vendor.keys, ...CODE_COMMON_KEYS].map((k) => k.label);
      expect(new Set(labels).size, vendor.name).toBe(labels.length);
    }
  });

  it("leaves the trailing Enter off a slash command, which is a second write", () => {
    for (const vendor of CLI_VENDORS) {
      for (const cmd of vendor.slashCmds) {
        expect(cmd.command.startsWith("/"), cmd.label).toBe(true);
        expect(cmd.command, cmd.label).not.toMatch(/[\r\n]/);
      }
    }
  });
});

describe("the keys shared by every program keyboard", () => {
  it("resolves every label to a real sequence rather than to its own name", () => {
    // `comboSequence` looks these up by label and falls through to sending the
    // label as text when it does not recognise one. So a set written with
    // "Escape" instead of "Esc" would type the word "escape" into the prompt,
    // and nothing else here would notice. This is that check.
    for (const key of CODE_NAV_KEYS) {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: a control sequence is the point
      expect(key.key, key.label).toMatch(/^[\x00-\x1f\x7f]/);
      expect(key.key.toLowerCase(), key.label).not.toBe(key.label.toLowerCase());
    }
  });

  it("can stop a generation and leave a prompt", () => {
    // Esc is how all three CLIs interrupt. Only `Esc Esc` used to be on the
    // row, which is rewind in Claude and edit-previous in Codex — so the key
    // for "stop" also did something else.
    const esc = CODE_NAV_KEYS.find((k) => k.label === "Esc");
    expect(esc?.key).toBe("\x1b");
    expect(CODE_NAV_KEYS.find((k) => k.label === "Enter")?.key).toBe("\r");
    // Shift+Tab is in the Claude and Codex sets, so the plain form has to be
    // pressable too — it is completion in all three and in the shell.
    expect(CODE_NAV_KEYS.find((k) => k.label === "Tab")?.key).toBe("\t");
  });

  it("gives git a way out of the pager it opens by default", () => {
    // `git log` and `git diff` both page, and the git keyboard had no keys at
    // all — only command chips — so there was no way to close one.
    expect(GIT_PAGER_KEYS.map((k) => k.key)).toContain("q");
  });
});
