import { useEffect } from "react";

export interface PrototypeVariant {
  key: string;
  name: string;
}

export function prototypeChromeEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test";
}

export function readPrototypeVariant(keys: string[], fallback: string): string {
  const value = new URLSearchParams(window.location.search).get("variant");
  return value && keys.includes(value) ? value : fallback;
}

export function PrototypeSwitcher({
  variants,
  current,
  onChange,
}: {
  variants: PrototypeVariant[];
  current: string;
  onChange: (key: string) => void;
}) {
  const keys = variants.map((variant) => variant.key);
  const index = Math.max(0, keys.indexOf(current));
  const active = variants[index] ?? variants[0];

  function cycle(delta: number) {
    const next = variants[(index + delta + variants.length) % variants.length];
    if (next) {
      onChange(next.key);
    }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        cycle(-1);
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        cycle(1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="prototype-switcher" data-testid="prototype-switcher">
      <button type="button" onClick={() => cycle(-1)} aria-label="Previous prototype variant">
        ←
      </button>
      <span>
        {active?.key} ({active?.name}) · PROTOTYPE
      </span>
      <button type="button" onClick={() => cycle(1)} aria-label="Next prototype variant">
        →
      </button>
    </div>
  );
}
