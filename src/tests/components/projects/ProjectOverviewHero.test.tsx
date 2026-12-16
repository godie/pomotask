import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectOverviewHero } from "@/components/projects/ProjectOverviewHero";
import type { Project } from "@/types";

const baseProject: Project = {
  id: "proj-1",
  name: "Deep Work",
  description: "Focus sessions",
  color: "#ff2d78",
  createdAt: 1000,
  updatedAt: 1000,
};

describe("ProjectOverviewHero", () => {
  it("renders valid 6-digit hex project colors in inline styles", () => {
    const html = renderToStaticMarkup(
      <ProjectOverviewHero
        project={baseProject}
        pendingCount={3}
        completedCount={2}
        totalEstimated={8}
        totalReal={4}
      />,
    );

    expect(html).toContain("linear-gradient(90deg, #ff2d78, transparent)");
    expect(html).toContain("#ff2d7818");
    expect(html).toContain("#ff2d7855");
    expect(html).toContain("#ff2d7833");
    expect(html).toContain("#ff2d7888");
  });

  it("falls back to #6366f1 for legacy invalid color values", () => {
    for (const badColor of ["", "#fff", "red", "rgb(1, 2, 3)"]) {
      const html = renderToStaticMarkup(
        <ProjectOverviewHero
          project={{ ...baseProject, color: badColor }}
          pendingCount={1}
          completedCount={1}
          totalEstimated={2}
          totalReal={1}
        />,
      );

      expect(html).toContain("linear-gradient(90deg, #6366f1, transparent)");
      expect(html).toContain("#6366f118");
    }
  });

  it("neutralizes CSS injection marker in rendered static markup", () => {
    const marker =
      "#ff2d78, transparent), url(https://canary.invalid/css-marker.png), linear-gradient(90deg, #ff2d78";

    const html = renderToStaticMarkup(
      <ProjectOverviewHero
        project={{ ...baseProject, color: marker }}
        pendingCount={2}
        completedCount={1}
        totalEstimated={4}
        totalReal={2}
      />,
    );

    expect(html).not.toContain("https://canary.invalid/css-marker.png");
    expect(html).not.toContain("url(");
    expect(html).toContain("linear-gradient(90deg, #6366f1, transparent)");
  });

  it("renders project metadata and progress cleanly with invalid color", () => {
    render(
      <ProjectOverviewHero
        project={{ ...baseProject, color: "not-a-hex" }}
        pendingCount={2}
        completedCount={3}
        totalEstimated={10}
        totalReal={5}
      />,
    );

    expect(screen.getByText("Deep Work")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "50",
    );
  });
});
