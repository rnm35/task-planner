import { describe, expect, it } from "vitest";
import { isCrossSiteRequest } from "./csrf";

const TRUSTED = ["https://tasks.example.com"];
const cookie = "taskplanner.session_token=abc.sig";

describe("isCrossSiteRequest", () => {
  it.each(["GET", "HEAD", "OPTIONS"])("never blocks safe method %s", (method) => {
    expect(isCrossSiteRequest(method, { cookie, origin: "https://evil.example" }, TRUSTED)).toBe(
      false,
    );
  });

  it.each(["POST", "PATCH", "PUT", "DELETE"])(
    "blocks %s with cookies from another origin",
    (method) => {
      expect(isCrossSiteRequest(method, { cookie, origin: "https://evil.example" }, TRUSTED)).toBe(
        true,
      );
    },
  );

  it("allows a trusted Origin", () => {
    expect(
      isCrossSiteRequest("POST", { cookie, origin: "https://tasks.example.com" }, TRUSTED),
    ).toBe(false);
  });

  it("falls back to the Referer's origin when Origin is absent", () => {
    expect(
      isCrossSiteRequest(
        "POST",
        { cookie, referer: "https://tasks.example.com/boards/1" },
        TRUSTED,
      ),
    ).toBe(false);
    expect(isCrossSiteRequest("POST", { cookie, referer: "https://evil.example/x" }, TRUSTED)).toBe(
      true,
    );
  });

  it("blocks cookie-bearing writes with no origin information, or an opaque 'null' origin", () => {
    expect(isCrossSiteRequest("DELETE", { cookie }, TRUSTED)).toBe(true);
    expect(isCrossSiteRequest("POST", { cookie, origin: "null" }, TRUSTED)).toBe(true);
    expect(isCrossSiteRequest("POST", { cookie, referer: "not a url" }, TRUSTED)).toBe(true);
  });

  it("doesn't interfere with requests that carry no cookies (they can't be authenticated anyway)", () => {
    expect(isCrossSiteRequest("POST", { origin: "https://evil.example" }, TRUSTED)).toBe(false);
  });

  it("matches origins exactly (no prefix or subdomain tricks)", () => {
    for (const origin of [
      "https://tasks.example.com.evil.example",
      "http://tasks.example.com",
      "https://tasks.example.com:8443",
    ]) {
      expect(isCrossSiteRequest("POST", { cookie, origin }, TRUSTED)).toBe(true);
    }
  });
});
