import { describe, expect, it } from "vitest";
import { loadConfig } from "./config";

const REQUIRED = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  AUTH_SECRET: "a".repeat(32),
};

describe("loadConfig", () => {
  it("applies defaults and parses the CORS allowlist", () => {
    const config = loadConfig({
      ...REQUIRED,
      CORS_ORIGINS: "https://a.example, https://b.example,",
    });
    expect(config).toMatchObject({
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: 3000,
      APP_ORIGIN: "http://localhost:5173",
      CORS_ORIGINS: ["https://a.example", "https://b.example"],
    });
  });

  it("fails fast with a readable message when required config is missing or wrong", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...REQUIRED, DATABASE_URL: "mysql://localhost/db" })).toThrow(
      /DATABASE_URL/,
    );
    expect(() => loadConfig({ ...REQUIRED, PORT: "http" })).toThrow(/PORT/);
  });

  it("refuses to start without a strong enough AUTH_SECRET", () => {
    expect(() => loadConfig({ DATABASE_URL: REQUIRED.DATABASE_URL })).toThrow(/AUTH_SECRET/);
    expect(() => loadConfig({ ...REQUIRED, AUTH_SECRET: "too-short" })).toThrow(
      /at least 32 characters/,
    );
  });
});
