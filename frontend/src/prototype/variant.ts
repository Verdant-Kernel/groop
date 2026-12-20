// PROTOTYPE: three visual systems on the live Groop shell, switchable via ?variant=.
// Throwaway. Do not fold this into main.

export type PrototypeVariant = "A" | "B" | "C" | "D";

export const PROTOTYPE_VARIANTS: {
  id: PrototypeVariant | null;
  key: string;
  name: string;
}[] = [
  { id: null, key: "current", name: "Current" },
  { id: "A", key: "A", name: "Library Night" },
  { id: "B", key: "B", name: "Afterglow" },
  { id: "C", key: "C", name: "Lounge" },
  { id: "D", key: "D", name: "Mix" },
];

export function readPrototypeVariant(
  search = typeof window === "undefined" ? "" : window.location.search,
): PrototypeVariant | null {
  const value = new URLSearchParams(search).get("variant");
  if (value === "A" || value === "B" || value === "C" || value === "D") {
    return value;
  }
  return null;
}

export function writePrototypeVariant(variant: PrototypeVariant | null): void {
  const url = new URL(window.location.href);
  if (variant) {
    url.searchParams.set("variant", variant);
  } else {
    url.searchParams.delete("variant");
  }
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}

export function cyclePrototypeVariant(
  current: PrototypeVariant | null,
  direction: -1 | 1,
): PrototypeVariant | null {
  const index = PROTOTYPE_VARIANTS.findIndex((item) => item.id === current);
  const next = (index + direction + PROTOTYPE_VARIANTS.length) % PROTOTYPE_VARIANTS.length;
  return PROTOTYPE_VARIANTS[next]?.id ?? null;
}

export function prototypeSwitcherVisible(): boolean {
  const env = typeof process === "undefined" ? undefined : process.env.NODE_ENV;
  return env !== "production" && env !== "test";
}
