import { describe, expect, it } from "vitest";
import { loadConfig } from "./config";

describe("loadConfig", () => {
  it("applies defaults and parses the CORS allowlist", () => {
    const config = loadConfig({
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
      CORS_ORIGINS: "https://a.example, https://b.example,",
    });
    expect(config).toMatchObject({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: 3000,
      CORS_ORIGINS: ["https://a.example", "https://b.example"],
    });
  });

  it("fails fast with a readable message when required config is missing or wrong", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ DATABASE_URL: "mysql://localhost/db" })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ DATABASE_URL: "postgres://localhost/db", PORT: "http" })).toThrow(
      /PORT/,
    );
  });
});
