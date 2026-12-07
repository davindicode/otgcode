import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { osc52Text } from "./clipboard";

/** `ESC ] 52 ; c ; <base64> BEL`, as xterm hands it over: everything after `52;`. */
const seq = (selection: string, text: string) => `${selection};${btoa(text)}`;

describe("osc52Text", () => {
  it("reads what a program asked the terminal to copy", () => {
    expect(osc52Text(seq("c", "sk-ant-api03-xyz"))).toBe("sk-ant-api03-xyz");
    // The selection is whatever the program named — c, p, s, or a digit. None
    // of them change where the text goes: this browser has one clipboard.
    expect(osc52Text(seq("p", "primary"))).toBe("primary");
    expect(osc52Text(seq("", "no selection named"))).toBe("no selection named");
  });

  it("decodes the bytes as UTF-8, not as one char each", () => {
    // atob alone turns "café" into "cafÃ©".
    expect(osc52Text(`c;${btoa(String.fromCharCode(99, 97, 102, 195, 169))}`)).toBe("café");
  });

  it("refuses a read, which is the host asking what you copied elsewhere", () => {
    expect(osc52Text("c;?")).toBeNull();
  });

  it("ignores a sequence it cannot make text out of", () => {
    expect(osc52Text("c;not base64 at all!")).toBeNull();
    expect(osc52Text("c;")).toBeNull();
    expect(osc52Text("nonsense")).toBeNull();
  });
});

/**
 * The half of this that is a contract with somebody else: xterm strips the
 * `52;` identifier before calling the handler, so the first `;` in what
 * arrives separates the selection from the payload. An xterm upgrade that
 * changed its mind would break copying and nothing else — silently, since a
 * sequence we cannot read is one we ignore.
 */
describe("what xterm hands the handler", () => {
  it("is the selection and the payload, with the identifier already gone", async () => {
    const term = new Terminal({ allowProposedApi: true });
    const copied: (string | null)[] = [];
    term.parser.registerOscHandler(52, (data) => {
      copied.push(osc52Text(data));
      return true;
    });

    await new Promise<void>((done) => term.write(`\x1b]52;c;${btoa("ya29.a0-token")}\x07`, done));
    expect(copied).toEqual(["ya29.a0-token"]);
  });
});
