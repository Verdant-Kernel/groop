// Prototype: Groop mark as a venn cluster with one singled-out pick.
// Not a face. Throwaway — do not ship as-is.

export type LogoVariant = "A" | "B" | "C" | "D" | "E";

export const LOGO_VARIANTS: {
  id: LogoVariant;
  name: string;
  note: string;
}[] = [
  {
    id: "A",
    name: "Source venn",
    note: "Closest to the generated art: pale members overlap, violet pick is translucent with a concentric ring.",
  },
  {
    id: "B",
    name: "Opaque pick",
    note: "Same clover, but the violet pick is solid. Cleaner at 16px; less glass, still a singled-out set.",
  },
  {
    id: "C",
    name: "Ring stack",
    note: "Stroke-only overlapping rings. The violet ring is the pick; no filled face-like disk.",
  },
  {
    id: "D",
    name: "Soft multiply",
    note: "All four circles share the same opacity so every lens shows. Stronger venn read.",
  },
  {
    id: "E",
    name: "Favicon clover",
    note: "Tighter overlap and a thicker pick ring, tuned so 16px still reads as group + singled-out.",
  },
];

const MARK_PROPS = {
  className: "brand-mark",
  viewBox: "0 0 64 64",
  "aria-hidden": true as const,
  focusable: false as const,
};

/** Shared clover geometry from the generated mark. */
const L = { cx: 21, cy: 35, r: 16 };
const R = { cx: 43, cy: 35, r: 16 };
const Btm = { cx: 32, cy: 47, r: 15 };
const Top = { cx: 32, cy: 24, r: 16.5 };

function PaleMembers({ opacity = 1 }: { opacity?: number }) {
  return (
    <>
      <circle cx={L.cx} cy={L.cy} r={L.r} fill="#f7f5f9" fillOpacity={opacity} />
      <circle cx={R.cx} cy={R.cy} r={R.r} fill="#f7f5f9" fillOpacity={opacity} />
      <circle cx={Btm.cx} cy={Btm.cy} r={Btm.r} fill="#f7f5f9" fillOpacity={opacity} />
    </>
  );
}

function MarkA() {
  return (
    <svg {...MARK_PROPS}>
      <PaleMembers opacity={0.94} />
      <circle cx={Top.cx} cy={Top.cy} r={Top.r} fill="#8455c7" fillOpacity={0.72} />
      <circle
        cx={Top.cx}
        cy={Top.cy - 1.2}
        r="5.2"
        fill="none"
        stroke="#2a1840"
        strokeOpacity={0.55}
        strokeWidth="2.4"
      />
    </svg>
  );
}

function MarkB() {
  return (
    <svg {...MARK_PROPS}>
      <PaleMembers />
      <circle cx={Top.cx} cy={Top.cy} r={Top.r} fill="#8455c7" />
      <circle cx={Top.cx} cy={Top.cy - 1} r="5.4" fill="none" stroke="#efe6fb" strokeWidth="2.6" />
    </svg>
  );
}

function MarkC() {
  return (
    <svg {...MARK_PROPS} fill="none">
      <circle cx={L.cx} cy={L.cy} r={L.r - 1} stroke="#f7f5f9" strokeWidth="5.5" />
      <circle cx={R.cx} cy={R.cy} r={R.r - 1} stroke="#f7f5f9" strokeWidth="5.5" />
      <circle cx={Btm.cx} cy={Btm.cy} r={Btm.r - 1} stroke="#f7f5f9" strokeWidth="5.5" />
      <circle cx={Top.cx} cy={Top.cy} r={Top.r - 1} stroke="#8455c7" strokeWidth="5.5" />
      <circle cx={Top.cx} cy={Top.cy - 1} r="4.8" stroke="#8455c7" strokeWidth="2.4" />
    </svg>
  );
}

function MarkD() {
  return (
    <svg {...MARK_PROPS}>
      <PaleMembers opacity={0.78} />
      <circle cx={Top.cx} cy={Top.cy} r={Top.r} fill="#8455c7" fillOpacity={0.62} />
      <circle
        cx={Top.cx}
        cy={Top.cy - 1.2}
        r="5"
        fill="none"
        stroke="#1a0f28"
        strokeOpacity={0.65}
        strokeWidth="2.6"
      />
    </svg>
  );
}

function MarkE() {
  return (
    <svg {...MARK_PROPS}>
      <circle cx="20" cy="36" r="14.5" fill="#f7f5f9" />
      <circle cx="44" cy="36" r="14.5" fill="#f7f5f9" />
      <circle cx="32" cy="46.5" r="13.5" fill="#f7f5f9" />
      <circle cx="32" cy="23.5" r="15" fill="#8455c7" fillOpacity={0.88} />
      <circle cx="32" cy="22.5" r="5.8" fill="none" stroke="#efe6fb" strokeWidth="3.2" />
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
