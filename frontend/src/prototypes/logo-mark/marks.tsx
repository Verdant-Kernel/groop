// Prototype: five Groop mark alternatives at real sizes, switchable via ?logo=.
// Throwaway — do not ship as-is.

export type LogoVariant = "A" | "B" | "C" | "D" | "E";

export const LOGO_VARIANTS: {
  id: LogoVariant;
  name: string;
  note: string;
}[] = [
  {
    id: "A",
    name: "Baseline",
    note: "Current mark. Head ring + shoulder path; reads as a frown at 16–28px.",
  },
  {
    id: "B",
    name: "Faceless pick",
    note: "Same cluster, violet pick with no person glyph. Nothing to frown.",
  },
  {
    id: "C",
    name: "Solid person",
    note: "Filled white head + body on violet. No stroke face; reads as a member.",
  },
  {
    id: "D",
    name: "Overlapping oo",
    note: "Two pale rings (the wordmark oo) with a violet pick ring. More abstract.",
  },
  {
    id: "E",
    name: "Three dots",
    note: "Three pale members + one violet. Built for 16px favicon first.",
  },
];

const MARK_PROPS = {
  className: "brand-mark",
  viewBox: "0 0 64 64",
  "aria-hidden": true as const,
  focusable: false as const,
};

function MarkA() {
  return (
    <svg {...MARK_PROPS} fill="none">
      <circle cx="20.8" cy="34.6" r="15.6" fill="#f7f5f9" />
      <circle cx="43.2" cy="34.6" r="15.6" fill="#f7f5f9" />
      <circle cx="32" cy="47.6" r="14.8" fill="#f7f5f9" />
      <circle cx="32" cy="23.8" r="16.8" fill="#8455c7" />
      <circle cx="32" cy="19.6" r="4.35" stroke="#efe6fb" strokeWidth="1.9" />
      <path
        d="M24 34.1c1.8-4.7 4.8-7 8-7s6.2 2.3 8 7"
        stroke="#efe6fb"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MarkB() {
  return (
    <svg {...MARK_PROPS} fill="none">
      <circle cx="20.8" cy="34.6" r="15.6" fill="#f7f5f9" />
      <circle cx="43.2" cy="34.6" r="15.6" fill="#f7f5f9" />
      <circle cx="32" cy="47.6" r="14.8" fill="#f7f5f9" />
      <circle cx="32" cy="23.8" r="16.8" fill="#8455c7" />
    </svg>
  );
}

function MarkC() {
  return (
    <svg {...MARK_PROPS} fill="none">
      <circle cx="20.8" cy="34.6" r="15.6" fill="#f7f5f9" />
      <circle cx="43.2" cy="34.6" r="15.6" fill="#f7f5f9" />
      <circle cx="32" cy="47.6" r="14.8" fill="#f7f5f9" />
      <circle cx="32" cy="23.8" r="16.8" fill="#8455c7" />
      <circle cx="32" cy="17.8" r="5.4" fill="#efe6fb" />
      <path d="M22.2 36.2c0-7.2 4.2-11 9.8-11s9.8 3.8 9.8 11z" fill="#efe6fb" />
    </svg>
  );
}

function MarkD() {
  return (
    <svg {...MARK_PROPS} fill="none">
      <circle cx="24" cy="34" r="17" stroke="#f7f5f9" strokeWidth="7" />
      <circle cx="40" cy="34" r="17" stroke="#f7f5f9" strokeWidth="7" />
      <circle cx="32" cy="22" r="12.5" stroke="#8455c7" strokeWidth="6.5" />
    </svg>
  );
}

function MarkE() {
  return (
    <svg {...MARK_PROPS} fill="none">
      <circle cx="18" cy="40" r="11" fill="#f7f5f9" />
      <circle cx="46" cy="40" r="11" fill="#f7f5f9" />
      <circle cx="32" cy="48" r="10" fill="#f7f5f9" />
      <circle cx="32" cy="20" r="13" fill="#8455c7" />
    </svg>
  );
}

export function LogoMark({ variant }: { variant: LogoVariant }) {
  switch (variant) {
    case "A":
      return <MarkA />;
    case "B":
      return <MarkB />;
    case "C":
      return <MarkC />;
    case "D":
      return <MarkD />;
    case "E":
      return <MarkE />;
  }
}

export function parseLogoVariant(raw: string | null): LogoVariant {
  if (raw === "A" || raw === "B" || raw === "C" || raw === "D" || raw === "E") {
    return raw;
  }
  return "A";
}
