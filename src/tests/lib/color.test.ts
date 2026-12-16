import { describe, it, expect } from "vitest";
import {
  DEFAULT_PROJECT_COLOR,
  isValidHexColor,
  sanitizeHexColor,
} from "@/lib/color";

const CSS_INJECTION_MARKER =
  "#ff2d78, transparent), url(https://canary.invalid/css-marker.png), linear-gradient(90deg, #ff2d78";

describe("lib/color", () => {
  describe("isValidHexColor", () => {
    it("accepts strict 6-digit hex colors", () => {
      expect(isValidHexColor("#6366f1")).toBe(true);
      expect(isValidHexColor("#ff2d78")).toBe(true);
      expect(isValidHexColor("#ABCDEF")).toBe(true);
      expect(isValidHexColor("#000000")).toBe(true);
      expect(isValidHexColor("#a1B2c3")).toBe(true);
    });

    it("rejects non-6-digit hex, named colors, CSS functions, and non-strings", () => {
      expect(isValidHexColor("#fff")).toBe(false);
      expect(isValidHexColor("#12345")).toBe(false);
      expect(isValidHexColor("#1234567")).toBe(false);
      expect(isValidHexColor("#12345678")).toBe(false);
      expect(isValidHexColor("6366f1")).toBe(false);
      expect(isValidHexColor("red")).toBe(false);
      expect(isValidHexColor("rgb(255, 0, 0)")).toBe(false);
      expect(isValidHexColor(" #6366f1 ")).toBe(false);
      expect(isValidHexColor("")).toBe(false);
      expect(isValidHexColor(CSS_INJECTION_MARKER)).toBe(false);
      expect(isValidHexColor(null)).toBe(false);
      expect(isValidHexColor(undefined)).toBe(false);
      expect(isValidHexColor(123456)).toBe(false);
    });
  });

  describe("sanitizeHexColor", () => {
    it("returns valid 6-digit hex colors unchanged", () => {
      expect(sanitizeHexColor("#6366f1")).toBe("#6366f1");
      expect(sanitizeHexColor("#ff2d78")).toBe("#ff2d78");
      expect(sanitizeHexColor("#10B981")).toBe("#10B981");
    });

    it("falls back to #6366f1 for invalid, missing, 3-digit, or injected values", () => {
      expect(sanitizeHexColor(undefined)).toBe(DEFAULT_PROJECT_COLOR);
      expect(sanitizeHexColor(null)).toBe(DEFAULT_PROJECT_COLOR);
      expect(sanitizeHexColor("")).toBe(DEFAULT_PROJECT_COLOR);
      expect(sanitizeHexColor("#abc")).toBe(DEFAULT_PROJECT_COLOR);
      expect(sanitizeHexColor("red")).toBe(DEFAULT_PROJECT_COLOR);
      expect(sanitizeHexColor(CSS_INJECTION_MARKER)).toBe(
        DEFAULT_PROJECT_COLOR,
      );
    });

    it("uses a valid custom fallback and guards against an invalid fallback", () => {
      expect(sanitizeHexColor("invalid", "#ff2d78")).toBe("#ff2d78");
      expect(sanitizeHexColor("invalid", "not-a-color")).toBe(
        DEFAULT_PROJECT_COLOR,
      );
    });
  });
});
