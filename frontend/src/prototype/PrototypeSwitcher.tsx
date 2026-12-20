// PROTOTYPE: floating variant switcher. Hidden in production and tests.

import { useEffect } from "react";
import {
  cyclePrototypeVariant,
  PROTOTYPE_VARIANTS,
  type PrototypeVariant,
  writePrototypeVariant,
} from "./variant";

export function PrototypeSwitcher({
  current,
  onChange,
}: {
  current: PrototypeVariant | null;
  onChange: (variant: PrototypeVariant | null) => void;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      const next = cyclePrototypeVariant(current, event.key === "ArrowRight" ? 1 : -1);
      writePrototypeVariant(next);
      onChange(next);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, onChange]);

  const meta = PROTOTYPE_VARIANTS.find((item) => item.id === current) ?? PROTOTYPE_VARIANTS[0];

  function step(direction: -1 | 1) {
    const next = cyclePrototypeVariant(current, direction);
    writePrototypeVariant(next);
    onChange(next);
  }

  return (
    <div className="prototype-switcher" data-testid="prototype-switcher">
      <button type="button" onClick={() => step(-1)} aria-label="Previous visual variant">
        ←
      </button>
      <span>
        {meta.key} ({meta.name})
      </span>
      <button type="button" onClick={() => step(1)} aria-label="Next visual variant">
        →
      </button>
    </div>
  );
}
