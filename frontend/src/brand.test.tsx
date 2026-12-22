import { afterEach, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import { GroopLockup, GroopMark } from "./ui";

afterEach(() => {
  cleanup();
});

test("GroopLockup shows Groop beside the decorative Venn mark", () => {
  render(<GroopLockup />);

  expect(screen.getByText("Groop")).toBeDefined();
  const mark = document.querySelector("svg");
  expect(mark).not.toBeNull();
  expect(mark?.getAttribute("aria-hidden")).toBe("true");
  expect(mark?.getAttribute("viewBox")).toBe("0 0 32 32");
  expect(mark?.querySelector('circle[cx="11"][cy="16"][r="9.5"]')?.getAttribute("fill")).toBe(
    "#f7f5f9",
  );
  expect(mark?.querySelector('circle[cx="21"][cy="16"][r="9.5"]')?.getAttribute("fill")).toBe(
    "#5c3994",
  );
  expect(
    mark
      ?.querySelector('path[d="M 16 7.922 A 9.5 9.5 0 0 1 16 24.078 A 9.5 9.5 0 0 1 16 7.922 Z"]')
      ?.getAttribute("fill"),
  ).toBe("#9b6fe0");
  expect(mark?.querySelector("[stroke]")).toBeNull();
});

test("standalone GroopMark is named Groop", () => {
  render(<GroopMark role="img" aria-label="Groop" />);

  const mark = screen.getByRole("img", { name: "Groop" });
  expect(mark.getAttribute("aria-hidden")).toBeNull();
  expect(mark.getAttribute("width")).toBe("24");
  expect(mark.getAttribute("height")).toBe("24");
});
