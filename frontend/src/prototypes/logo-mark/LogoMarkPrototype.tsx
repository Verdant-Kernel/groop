// Prototype switcher + size strip for Groop mark alternatives.
// Throwaway — do not ship as-is.

import { useEffect, useState } from "react";
import { LOGO_VARIANTS, LogoMark, parseLogoVariant, type LogoVariant } from "./marks";
import "./logo-mark-prototype.css";

function readLogoFromUrl(): LogoVariant {
  return parseLogoVariant(new URLSearchParams(window.location.search).get("logo"));
}

function writeLogoToUrl(variant: LogoVariant) {
  const url = new URL(window.location.href);
  url.searchParams.set("logo", variant);
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}

export function useLogoPrototypeVariant(): LogoVariant {
  const [variant, setVariant] = useState<LogoVariant>(() => readLogoFromUrl());

  useEffect(() => {
    const onPop = () => setVariant(readLogoFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return variant;
}

export function setLogoPrototypeVariant(variant: LogoVariant) {
  writeLogoToUrl(variant);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function cycle(current: LogoVariant, delta: number): LogoVariant {
  const ids = LOGO_VARIANTS.map((item) => item.id);
  const index = ids.indexOf(current);
  return ids[(index + delta + ids.length) % ids.length];
}

export function LogoMarkPrototypeBar({ variant }: { variant: LogoVariant }) {
  const meta = LOGO_VARIANTS.find((item) => item.id === variant) ?? LOGO_VARIANTS[0];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setLogoPrototypeVariant(cycle(readLogoFromUrl(), -1));
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setLogoPrototypeVariant(cycle(readLogoFromUrl(), 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="logo-proto" data-testid="logo-mark-prototype">
      <div className="logo-proto-strip" aria-hidden="true">
        <div className="logo-proto-strip-panel logo-proto-strip-dark">
          {[16, 22, 28, 64].map((size) => (
            <span
              key={`d-${size}`}
              className="logo-proto-size"
              style={{ width: size, height: size }}
            >
              <LogoMark variant={variant} />
            </span>
          ))}
        </div>
        <div className="logo-proto-strip-panel logo-proto-strip-light">
          {[16, 22, 28, 64].map((size) => (
            <span
              key={`l-${size}`}
              className="logo-proto-size"
              style={{ width: size, height: size }}
            >
              <LogoMark variant={variant} />
            </span>
          ))}
        </div>
        <p className="logo-proto-note">{meta.note}</p>
      </div>
      <div className="logo-proto-bar">
        <button
          type="button"
          className="logo-proto-btn"
          aria-label="Previous logo variant"
          onClick={() => setLogoPrototypeVariant(cycle(variant, -1))}
        >
          ←
        </button>
        <span className="logo-proto-label">
          {variant} ({meta.name})
        </span>
        <button
          type="button"
          className="logo-proto-btn"
          aria-label="Next logo variant"
          onClick={() => setLogoPrototypeVariant(cycle(variant, 1))}
        >
          →
        </button>
      </div>
    </div>
  );
}
