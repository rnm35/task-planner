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

  it("defaults to printing emails locally, and refuses that for a deployed app", () => {
    expect(loadConfig(REQUIRED).EMAIL_TRANSPORT).toBe("console");
    const deployed = {
      ...REQUIRED,
      NODE_ENV: "production",
      APP_ORIGIN: "https://tasks.example.com",
    };
    expect(() => loadConfig(deployed)).toThrow(/EMAIL_TRANSPORT/);
    // The production build run locally (docker compose) may still print emails.
    const local = { ...REQUIRED, NODE_ENV: "production", APP_ORIGIN: "http://localhost:8080" };
    expect(loadConfig(local).EMAIL_TRANSPORT).toBe("console");
  });

  it("lets a deployed demo print emails only when that is asked for explicitly", () => {
    const deployed = {
      ...REQUIRED,
      NODE_ENV: "production",
      APP_ORIGIN: "https://tasks.example.com",
    };
    expect(loadConfig({ ...deployed, ALLOW_CONSOLE_EMAIL: "true" })).toMatchObject({
      EMAIL_TRANSPORT: "console",
      ALLOW_CONSOLE_EMAIL: true,
    });
    expect(() => loadConfig({ ...deployed, ALLOW_CONSOLE_EMAIL: "false" })).toThrow(
      /EMAIL_TRANSPORT/,
    );
    expect(() => loadConfig({ ...deployed, ALLOW_CONSOLE_EMAIL: "maybe" })).toThrow(
      /ALLOW_CONSOLE_EMAIL/,
    );
  });

  it("requires an API key for the resend transport", () => {
    expect(() => loadConfig({ ...REQUIRED, EMAIL_TRANSPORT: "resend" })).toThrow(/RESEND_API_KEY/);
    expect(() =>
      loadConfig({ ...REQUIRED, EMAIL_TRANSPORT: "resend", RESEND_API_KEY: "" }),
    ).toThrow(/RESEND_API_KEY/);
    expect(loadConfig({ ...REQUIRED, RESEND_API_KEY: "" }).RESEND_API_KEY).toBeUndefined();
    const config = loadConfig({
      ...REQUIRED,
      NODE_ENV: "production",
      EMAIL_TRANSPORT: "resend",
      RESEND_API_KEY: "re_123",
    });
    expect(config.EMAIL_TRANSPORT).toBe("resend");
  });

  it("refuses to start without a strong enough AUTH_SECRET", () => {
    expect(() => loadConfig({ DATABASE_URL: REQUIRED.DATABASE_URL })).toThrow(/AUTH_SECRET/);
    expect(() => loadConfig({ ...REQUIRED, AUTH_SECRET: "too-short" })).toThrow(
      /at least 32 characters/,
    );
  });
});
