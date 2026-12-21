// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import {
  hashPasswordSecret,
  isPasswordHashCurrent,
  verifyPasswordSecret,
} from "../../../convex/lib/passwordCrypto";

describe("passwordCrypto", () => {
  it("hashes with the PBKDF2 format and verifies the correct password", async () => {
    const hash = await hashPasswordSecret("e2e-password-123");

    expect(hash.startsWith("pbkdf2-sha256$600000$")).toBe(true);
    expect(hash).not.toContain("e2e-password-123");
    expect(hash.split("$")).toHaveLength(4);
    await expect(
      verifyPasswordSecret("e2e-password-123", hash, () => Promise.resolve(false)),
    ).resolves.toBe(true);
  });

  it("uses a random salt per hash", async () => {
    const first = await hashPasswordSecret("same-password");
    const second = await hashPasswordSecret("same-password");

    expect(first).not.toBe(second);
  });

  it("rejects a wrong password", async () => {
    const hash = await hashPasswordSecret("e2e-password-123");

    await expect(
      verifyPasswordSecret("wrong-password", hash, () => Promise.resolve(false)),
    ).resolves.toBe(false);
  });

  it("rejects malformed hashes with the PBKDF2 prefix", async () => {
    const legacy = vi.fn(() => Promise.resolve(true));

    for (const bad of [
      "pbkdf2-sha256$600000$abcd",
      "pbkdf2-sha256$not-a-number$abcd$ef01",
      "pbkdf2-sha256$600000$zzzz$ef01",
      "pbkdf2-sha256$600000$abcd$ef01",
      "pbkdf2-sha256$0$abcd$ef01",
    ]) {
      await expect(verifyPasswordSecret("pw", bad, legacy)).resolves.toBe(false);
    }
    expect(legacy).not.toHaveBeenCalled();
  });

  it("delegates legacy hashes to the legacy verifier", async () => {
    const legacy = vi.fn(() => Promise.resolve(true));

    await expect(
      verifyPasswordSecret("pw", "salt:hash", legacy),
    ).resolves.toBe(true);
    expect(legacy).toHaveBeenCalledWith("pw", "salt:hash");
  });

  it("only treats the current iteration count as current", () => {
    expect(isPasswordHashCurrent("pbkdf2-sha256$600000$abcd$ef01")).toBe(
      true,
    );
    expect(isPasswordHashCurrent("pbkdf2-sha256$10000$abcd$ef01")).toBe(
      false,
    );
    expect(isPasswordHashCurrent("salt:hash")).toBe(false);
  });

  it("verifies older PBKDF2 hashes with PBKDF2, not the legacy verifier", async () => {
    const legacy = vi.fn(() => Promise.resolve(true));

    await expect(
      verifyPasswordSecret("pw", "pbkdf2-sha256$10000$abcd$ef01", legacy),
    ).resolves.toBe(false);
    expect(legacy).not.toHaveBeenCalled();
  });
});
