import { describe, it, expect } from "vitest";
import { mapConvexProjectToPomotask } from "@/lib/convex-mappers";
import type { Doc } from "../../../convex/_generated/dataModel";

const CSS_INJECTION_MARKER =
  "#ff2d78, transparent), url(https://canary.invalid/css-marker.png), linear-gradient(90deg, #ff2d78";

function makeConvexProject(
  overrides: Partial<Doc<"projects">> = {},
): Doc<"projects"> {
  return {
    _id: "proj_1" as Doc<"projects">["_id"],
    _creationTime: 1000,
    ownerUserId: "user_1" as Doc<"projects">["ownerUserId"],
    name: "Test Project",
    color: "#6366f1",
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

describe("mapConvexProjectToPomotask", () => {
  it("preserves valid 6-digit hex colors", () => {
    const mapped = mapConvexProjectToPomotask(
      makeConvexProject({ color: "#ff2d78" }),
    );
    expect(mapped.color).toBe("#ff2d78");
  });

  it("falls back to #6366f1 when color is missing, 3-digit, or malformed", () => {
    expect(
      mapConvexProjectToPomotask(makeConvexProject({ color: undefined })).color,
    ).toBe("#6366f1");
    expect(
      mapConvexProjectToPomotask(makeConvexProject({ color: "#f00" })).color,
    ).toBe("#6366f1");
    expect(
      mapConvexProjectToPomotask(
        makeConvexProject({ color: CSS_INJECTION_MARKER }),
      ).color,
    ).toBe("#6366f1");
  });
});
