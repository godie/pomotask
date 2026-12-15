import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PixcompBadge } from "@/components/ui/PixcompBadge";

describe("PixcompBadge", () => {
  it("links to Pixcomp and its socials with the copyright year", () => {
    render(<PixcompBadge />);
    expect(screen.getByAltText("Pixcomp").closest("a")).toHaveAttribute(
      "href",
      "https://pixcomp.com",
    );
    expect(screen.getByAltText("Pixcomp")).toHaveAttribute(
      "src",
      "/img/powered-pixcomp.png",
    );
    expect(screen.getByText(/2026/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /facebook/i }),
    ).toHaveAttribute("href", "https://www.facebook.com/PixcompStudio/");
    expect(
      screen.getByRole("link", { name: /instagram/i }),
    ).toHaveAttribute("href", "https://www.instagram.com/pixcompstudio");
  });
});
