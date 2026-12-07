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
  it("sends a control sequence, or the one character its label names", () => {
    for (const key of all) {
      // What this is really guarding is a key whose sequence is its own label
      // text — the opencode set was once written against the old TUI and sent
      // words into the prompt. A control sequence is fine, and so is a single
      // printable character whose label is that character: agy binds plain y
      // and n for tool confirmations, the way tmux binds y for confirm-before.
      // A label may name the character rather than equal it — Shift+A sends A —
      // so the character has to be the one the label ends in. Case-sensitive,
      // so a Ctrl+O that forgot its control code and sends "o" is still caught.
      // biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point of the assertion
      const isControl = /^[\x00-\x1f\x7f]/.test(key.key);
      const isNamedChar = key.key.length === 1 && key.label.endsWith(key.key);
      expect(isControl || isNamedChar, `${key.label} sends ${JSON.stringify(key.key)}`).toBe(true);
    }
  });

  it("answers agy's tool confirmations, which are plain letters", () => {
    // agy is the only one of the four that confirms with a letter rather than
    // a numbered list you arrow through: `confirm.yes` and `confirm.no` are
    // bound to y and n. Without these the keyboard could watch it ask for
    // permission and have no way to answer.
    const agy = CLI_VENDORS.find((v) => v.name === "agy");
    expect(agy, "agy vendor").toBeDefined();
    expect(agy?.keys.find((k) => k.label === "y")?.key).toBe("y");
    expect(agy?.keys.find((k) => k.label === "n")?.key).toBe("n");
  });

  it("encodes agy's modified keys the way a terminal sends them", () => {
    const agy = CLI_VENDORS.find((v) => v.name === "agy");
    const key = (label: string) => agy?.keys.find((k) => k.label === label)?.key;
    // Alt is ESC then the character; the arrows and Home/End take a CSI
    // modifier parameter — 2 for shift, 5 for ctrl.
    expect(key("Alt+J")).toBe("\x1bj");
    expect(key("Shift+↑")).toBe("\x1b[1;2A");
    expect(key("Ctrl+Home")).toBe("\x1b[1;5H");
    expect(key("Shift+Tab")).toBe("\x1b[Z");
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

describe("every CLI keyboard can answer what the CLI asks", () => {
  // The recurring failure in this file and in the tmux keys is a keyboard that
  // watches a prompt go up and cannot answer it. Each of these is the key the
  // CLI's own docs name for approving a tool call.
  const approval: Record<string, string> = {
    agy: "y",
    omp: "\x11", // Ctrl+Q
  };

  for (const [name, key] of Object.entries(approval)) {
    it(`${name} can approve a pending tool call`, () => {
      const vendor = CLI_VENDORS.find((v) => v.name === name);
      expect(vendor, name).toBeDefined();
      expect(vendor?.keys.map((k) => k.key)).toContain(key);
    });
  }

  it("keeps in the shared set only what every CLI agrees on", () => {
    // Ctrl+L was in here while it cleared in Claude, did nothing in opencode,
    // opened pi's model picker and started omp's live voice mode. A key whose
    // meaning changes per CLI belongs in the vendor sets, worded for each.
    expect(CODE_COMMON_KEYS.map((k) => k.label)).toEqual(["Ctrl+C", "Ctrl+J"]);
    for (const vendor of CLI_VENDORS) {
      const ctrlL = vendor.keys.find((k) => k.label === "Ctrl+L");
      // Either the vendor says what Ctrl+L does for it, or it does not offer
      // the key at all — opencode binds it to nothing.
      if (ctrlL) expect(ctrlL.title.length, vendor.name).toBeGreaterThan(10);
    }
    expect(CLI_VENDORS.find((v) => v.name === "opencode")?.keys.some((k) => k.label === "Ctrl+L")).toBe(false);
  });
});

/**
 * Paging the transcript, which is what made these keyboards usable on their
 * own: before this only agy had anything that scrolled.
 */
describe("scrolling a CLI's own transcript", () => {
  it("pages every CLI that owns its screen, and none of the two that do not", () => {
    for (const vendor of CLI_VENDORS) {
      const pages = ["PgUp", "PgDn"].every((label) => vendor.keys.some((k) => k.label === label));
      expect(pages, `${vendor.name}, altScreen ${vendor.altScreen}`).toBe(vendor.altScreen);
    }
  });

  it("encodes the modified page and arrow keys the way a terminal sends them", () => {
    const key = (name: string, label: string) =>
      CLI_VENDORS.find((v) => v.name === name)?.keys.find((k) => k.label === label)?.key;
    // The tilde keys carry the modifier before the `~`, the arrows after a
    // `1;` — 3 is alt, 5 ctrl, 6 ctrl+shift — and Ctrl+Alt is ESC then the
    // control code. Hand-spelling any of these is how they drift.
    expect(key("omp", "PgUp")).toBe("\x1b[5~");
    expect(key("omp", "Alt+PgUp")).toBe("\x1b[5;3~");
    expect(key("omp", "Ctrl+↑")).toBe("\x1b[1;5A");
    expect(key("pi", "Ctrl+Shift+↑")).toBe("\x1b[1;6A");
    expect(key("opencode", "Ctrl+Alt+U")).toBe("\x1b\x15");
    expect(key("opencode", "Home")).toBe("\x1b[H");
  });
});
