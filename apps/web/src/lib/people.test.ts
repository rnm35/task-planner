import { describe, expect, it } from "vitest";
import { initials } from "./people";

describe("initials", () => {
  it("takes the first and last name's first letters", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("  grace   brewster murray hopper ")).toBe("GH");
    expect(initials("Demo visitor")).toBe("DV");
  });

  it("copes with one name, empty names and characters outside the basic plane", () => {
    expect(initials("Ada")).toBe("A");
    expect(initials("   ")).toBe("?");
    expect(initials("𝒜da Lovelace")).toBe("𝒜L");
  });
});
