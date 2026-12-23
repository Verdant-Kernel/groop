import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { client } from "../api/client";
import type { GroupGameDetailBody, GroupListItem, SourceRecord } from "../api/gen/types.gen";
import {
  ada,
  installTestApiAdapter,
  type InstalledTestApiAdapter,
  type TestApiSeedOptions,
} from "../test/api-adapter";
import {
  buildDetailCorrectionInput,
  buildNeedsInfoCorrectionInput,
  diffBooleanOverride,
  formatReleaseDate,
  formatSourceRecord,
  parseCap,
  type DetailCorrectionDraft,
  type NeedsInfoRowDraft,
} from "./metadata-correction";
import {
  fetchNeedsInfoCount,
  GamePoolWorkspace,
  type GamePoolView,
  type GamePoolWorkspaceProps,
} from "./GamePoolWorkspace";

let adapter: InstalledTestApiAdapter | undefined;
const correctionBodies: unknown[] = [];

afterEach(() => {
  cleanup();
  adapter?.restore();
  adapter = undefined;
  correctionBodies.length = 0;
});

const groupOne: GroupListItem = {
  id: 1,
  name: "Dev Group",
  role: "owner",
  membersCanInvite: false,
};
const groupTwo: GroupListItem = {
  id: 2,
  name: "Weekend",
  role: "owner",
  membersCanInvite: false,
};

const twoGroups = [
  {
    id: 1,
    name: "Dev Group",
    membersCanInvite: false,
    inviteToken: "dev-invite",
    members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
  },
  {
    id: 2,
    name: "Weekend",
    membersCanInvite: false,
    inviteToken: "weekend",
    members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
  },
];

function install(options?: TestApiSeedOptions) {
  adapter = installTestApiAdapter({ signedIn: ada, ...options });
  const previous = client.getConfig().fetch;
  client.setConfig({
    fetch: (async (input, init) => {
      const request =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input : String(input), init);
      if (request.method === "PUT" && request.url.includes("/correction")) {
        correctionBodies.push(JSON.parse(await request.clone().text()));
      }
      return (previous ?? fetch)(input, init);
    }) as typeof fetch,
  });
  return adapter;
}

function helldiversDetail(overrides: Partial<GroupGameDetailBody> = {}): GroupGameDetailBody {
  return {
    id: 1,
    name: "HELLDIVERS 2",
    coverUrl: "",
    releaseStage: "released",
    tags: ["TPS"],
    owners: [{ userId: 1, displayName: "Ada" }],
    ownerCount: 1,
    singlePlayerOnly: false,
    freeToPlay: false,
    singleCopyFriendsPass: false,
    multiplayerViaMod: false,
    cap: { value: 4, source: "PCGamingWiki", kind: "co-op" },
    modes: ["coop"],
    enrichmentStatus: "ok",
    ownedByMe: true,
    manualOwnedByMe: false,
    customTags: [],
    attribution: { cap: "PCGamingWiki" },
    sources: [],
    ...overrides,
  };
}

const emptyDetailDraft: DetailCorrectionDraft = {
  onlineMax: "",
  onlineCoopMax: "",
  lanMax: "",
  localMax: "",
  freeToPlay: false,
  singleCopyFriendsPass: false,
  multiplayerViaMod: false,
  modNote: "",
};

type HostProps = {
  activeGroup: GroupListItem | null;
  view?: GamePoolView;
  onOpenGame?: GamePoolWorkspaceProps["onOpenGame"];
  onBack?: GamePoolWorkspaceProps["onBack"];
};

function Host({ activeGroup, view: initialView = "games", onOpenGame, onBack }: HostProps) {
  const [view, setView] = useState(initialView);
  const [needsCount, setNeedsCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setView(initialView);
  }, [initialView]);
  return (
    <>
      <p data-testid="needs-info-count">{needsCount === null ? "" : String(needsCount)}</p>
      {error ? (
        <p role="alert" data-testid="workspace-error">
          {error}
        </p>
      ) : null}
      <GamePoolWorkspace
        key={activeGroup?.id ?? "no-group"}
        activeGroup={activeGroup}
        view={view}
        onOpenGame={onOpenGame}
        onBack={onBack}
        onNeedsInfoCountChange={setNeedsCount}
        onError={setError}
      />
    </>
  );
}

test("parseCap keeps positive integers and rejects empty, non-integer, and non-positive values", () => {
  expect(parseCap("1")).toBe(1);
  expect(parseCap("4")).toBe(4);
  expect(parseCap(" 4 ")).toBe(4);
  expect(parseCap("")).toBeUndefined();
  expect(parseCap("   ")).toBeUndefined();
  expect(parseCap("0")).toBeUndefined();
  expect(parseCap("-2")).toBeUndefined();
  expect(parseCap("1.5")).toBeUndefined();
  expect(parseCap("nope")).toBeUndefined();
});

test("diffBooleanOverride omits unchanged defaults and returns explicit true or false otherwise", () => {
  expect(diffBooleanOverride(false, false)).toBeUndefined();
  expect(diffBooleanOverride(true, true)).toBeUndefined();
  expect(diffBooleanOverride(false, true)).toBe(false);
  expect(diffBooleanOverride(true, false)).toBe(true);
  expect(diffBooleanOverride(true, true, true)).toBe(true);
  expect(diffBooleanOverride(false, false, false)).toBe(false);
  expect(diffBooleanOverride(false, true, false)).toBe(false);
});

test("formatReleaseDate uses day month year", () => {
  expect(formatReleaseDate("2024-02-08")).toBe("8 Feb 2024");
  expect(formatReleaseDate("2012-10-16")).toBe("16 Oct 2012");
  expect(formatReleaseDate("Jan 23, 2018")).toBe("23 Jan 2018");
  expect(formatReleaseDate("1 Jun, 2027")).toBe("1 Jun 2027");
  expect(formatReleaseDate("16 Oct, 2012")).toBe("16 Oct 2012");
  expect(formatReleaseDate("Coming soon")).toBe("Coming soon");
});

test("formatSourceRecord matches Game detail provenance copy", () => {
  const record: SourceRecord = {
    onlineCoopMax: 4,
    modes: ["coop"],
    tags: ["TPS"],
    releaseStage: "released",
    freeToPlay: false,
  };
  expect(formatSourceRecord(record)).toBe(" co-op 4 · coop · TPS · released");
  expect(formatSourceRecord({ releaseStage: "early_access", freeToPlay: true })).toBe(
    " free-to-play · early access",
  );
  expect(formatSourceRecord({})).toBe(" no source fields");
});

test("buildDetailCorrectionInput diffs caps and boolean flags against resolved Game detail", () => {
  const game = helldiversDetail();
  expect(
    buildDetailCorrectionInput(game, {
      ...emptyDetailDraft,
      onlineMax: "6",
      freeToPlay: true,
      singleCopyFriendsPass: true,
    }),
  ).toEqual({
    onlineMax: 6,
    onlineCoopMax: undefined,
    lanMax: undefined,
    localMax: undefined,
    freeToPlay: true,
    singleCopyFriendsPass: true,
    multiplayerViaMod: undefined,
    modNote: undefined,
    singlePlayerOnly: undefined,
  });

  const corrected = helldiversDetail({
    freeToPlay: true,
    singleCopyFriendsPass: true,
    multiplayerViaMod: true,
    correction: {
      freeToPlay: true,
      singleCopyFriendsPass: true,
      multiplayerViaMod: true,
      modNote: "Nitrox",
      updatedByUserId: 1,
      updatedByDisplayName: "Ada",
      updatedAt: "2026-12-21T00:00:00Z",
    },
  });
  expect(
    buildDetailCorrectionInput(corrected, {
      ...emptyDetailDraft,
      freeToPlay: false,
      singleCopyFriendsPass: false,
      multiplayerViaMod: false,
      modNote: "  ",
    }),
  ).toMatchObject({
    freeToPlay: false,
    singleCopyFriendsPass: false,
    multiplayerViaMod: false,
    modNote: undefined,
  });
});

test("buildNeedsInfoCorrectionInput sends explicit false when unchecking previously true flags", () => {
  const draft: NeedsInfoRowDraft = {
    onlineMax: "4",
    onlineCoopMax: "",
    freeToPlay: false,
    singleCopyFriendsPass: false,
  };
  expect(
    buildNeedsInfoCorrectionInput({ freeToPlay: true, singleCopyFriendsPass: true }, draft),
  ).toEqual({
    onlineMax: 4,
    onlineCoopMax: undefined,
    freeToPlay: false,
    singleCopyFriendsPass: false,
  });
  expect(
    buildNeedsInfoCorrectionInput(
      { freeToPlay: false, singleCopyFriendsPass: false },
      { ...draft, onlineMax: "", freeToPlay: false, singleCopyFriendsPass: false },
    ),
  ).toEqual({
    onlineMax: undefined,
    onlineCoopMax: undefined,
    freeToPlay: undefined,
    singleCopyFriendsPass: undefined,
  });
});

test("fetchNeedsInfoCount reports Needs Info length for a Group", async () => {
  install();
  expect(await fetchNeedsInfoCount(1)).toEqual({ count: 1 });
});

test("empty Group states render without network requests", async () => {
  const installed = install();
  const { rerender } = render(<Host activeGroup={null} view="games" />);
  expect(screen.getByTestId("view-games").textContent).toContain(
    "Create or join a Group to browse Games owned by Members.",
  );
  rerender(<Host activeGroup={null} view="upcoming" />);
  await waitFor(() => {
    expect(screen.getByTestId("view-upcoming").textContent).toContain(
      "Create or join a Group to track upcoming Games.",
    );
  });
  rerender(<Host activeGroup={null} view="needs-info" />);
  await waitFor(() => {
    expect(screen.getByTestId("view-needs-info").textContent).toContain(
      "Create or join a Group to backfill missing player counts.",
    );
  });
  expect(installed.requests).toEqual([]);
});

test("Games filtering covers search, single-player, dismissed, status, interest, and Custom Tags", async () => {
  install({
    initialGroupStatus: { 1: { 1: "dismissed", 9: "backlog" } },
    initialStandingInterest: { 1: { 9: "keen" } },
    initialCustomTags: { 1: { 9: ["optional-pvp"] } },
  });
  render(<Host activeGroup={groupOne} view="games" />);

  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  expect(screen.queryByTestId("game-row-1")).toBeNull();
  expect(screen.queryByTestId("game-row-8")).toBeNull();

  fireEvent.click(screen.getByTestId("show-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Dismissed");
  });

  fireEvent.click(screen.getByTestId("show-single-player"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-8")).toBeDefined();
  });

  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "stellar" } });
  await waitFor(() => {
    expect(screen.queryByTestId("game-row-9")).toBeNull();
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "" } });
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("filter-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("filter-status-backlog"));
  fireEvent.click(screen.getByTestId("filter-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("filter-interest-keen"));
  fireEvent.click(screen.getByTestId("filter-tag-optional-pvp"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });
});

test("Games Unset count covers matching Games with no Standing Interest and applies the Unset filter", async () => {
  install({
    initialGroupStatus: { 1: { 1: "dismissed", 9: "backlog" } },
    initialStandingInterest: { 1: { 9: "keen" } },
  });
  render(<Host activeGroup={groupOne} view="games" />);

  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
    expect(screen.getByTestId("game-row-9")).toBeDefined();
  });
  expect(screen.queryByTestId("game-row-1")).toBeNull();
  expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("1 unset");
  expect(screen.getByTestId("filter-interest-unset-count").getAttribute("aria-pressed")).toBe(
    "false",
  );

  fireEvent.click(screen.getByTestId("show-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("2 unset");
  });

  fireEvent.click(screen.getByTestId("filter-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
    expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("0 unset");
  });

  fireEvent.click(screen.getByTestId("filter-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("filter-interest-unset-count"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("filter-interest-unset-count").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByTestId("game-row-4")).toBeDefined();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("game-row-9")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("filter-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("game-row-9")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("filter-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("game-row-9")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("game-row-okay-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("game-row-4")).toBeNull();
    expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("1 unset");
  });
});

test("Games filter groups keep Mode separate from Tags and toggle exclusive Mode chips", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);

  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });

  const filters = screen.getByTestId("games-filters");
  expect(filters.textContent).not.toContain("Pool");
  const status = screen.getByTestId("games-filter-status");
  const interest = screen.getByTestId("games-filter-interest");
  const mode = screen.getByTestId("games-filter-mode");
  const tags = screen.getByTestId("games-filter-tags");
  expect(status.compareDocumentPosition(interest) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(interest.compareDocumentPosition(mode) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(mode.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(mode.contains(screen.getByTestId("filter-mode-coop"))).toBe(true);
  expect(mode.contains(screen.getByTestId("filter-mode-pvp"))).toBe(true);
  expect(tags.contains(screen.getByTestId("filter-mode-coop"))).toBe(false);
  expect(screen.queryByTestId("filter-status-all")).toBeNull();
  expect(screen.queryByTestId("filter-interest-all")).toBeNull();
  expect(screen.queryByTestId("filter-tag-all")).toBeNull();
  expect(status.querySelector(".filter-label")?.textContent).toBe("Group Status");
  expect(
    status.querySelector(".filter-options")?.contains(screen.getByTestId("filter-status-watching")),
  ).toBe(true);
  expect(
    tags.querySelector(".filter-options")?.contains(screen.getByTestId("games-tag-picker")),
  ).toBe(true);
  const lastShortcut = tags.querySelectorAll(".filter-options .chip");
  expect(
    lastShortcut[lastShortcut.length - 1]?.compareDocumentPosition(
      screen.getByTestId("games-tag-picker"),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    screen
      .getByTestId("games-tag-picker")
      .closest(".field-with-icon")
      ?.querySelector(".field-icon"),
  ).toBeTruthy();

  fireEvent.click(screen.getByTestId("filter-mode-coop"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-mode-coop").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.getByTestId("game-row-9")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("filter-mode-pvp"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-mode-pvp").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("filter-mode-coop").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("game-row-4")).toBeDefined();
    expect(screen.queryByTestId("game-row-1")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("filter-mode-pvp"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-mode-pvp").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
});

test("Games popular metadata shortcuts rank from the visible pool and stay stable while filtering", async () => {
  install({
    initialGameOverrides: {
      1: { tags: ["TPS", "Action", "Shooter"] },
      4: { tags: ["Grand Strategy", "TPS"] },
      9: { tags: ["Adventure", "TPS", "Indie"] },
    },
    initialCustomTags: { 1: { 9: ["optional-pvp"] } },
    initialGroupStatus: { 1: { 1: "dismissed", 9: "backlog" } },
  });
  render(<Host activeGroup={groupOne} view="games" />);

  await waitFor(() => {
    expect(screen.getByTestId("filter-tag-TPS")).toBeDefined();
  });
  expect(screen.queryByTestId("filter-tag-Action")).toBeNull();
  expect(screen.queryByTestId("filter-tag-Shooter")).toBeNull();
  const tps = screen.getByTestId("filter-tag-TPS");
  const adventure = screen.getByTestId("filter-tag-Adventure");
  const grand = screen.getByTestId("filter-tag-Grand Strategy");
  const indie = screen.getByTestId("filter-tag-Indie");
  const custom = screen.getByTestId("filter-tag-optional-pvp");
  expect(tps.compareDocumentPosition(adventure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(adventure.compareDocumentPosition(grand) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(grand.compareDocumentPosition(indie) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(indie.compareDocumentPosition(custom) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(screen.getByTestId("filter-status-backlog"));
  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "star" } });
  fireEvent.click(screen.getByTestId("filter-mode-coop"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9")).toBeDefined();
  });
  expect(screen.getByTestId("filter-tag-TPS")).toBeDefined();
  expect(screen.queryByTestId("filter-tag-Action")).toBeNull();
  expect(screen.getByTestId("filter-tag-Indie")).toBeDefined();

  fireEvent.click(screen.getByTestId("show-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-tag-Action")).toBeDefined();
    expect(screen.queryByTestId("filter-tag-Shooter")).toBeNull();
  });
  const action = screen.getByTestId("filter-tag-Action");
  expect(
    screen.getByTestId("filter-tag-TPS").compareDocumentPosition(action) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("Games tag picker selects a remaining tag as a removable chip and ANDs with Mode", async () => {
  install({
    initialGameOverrides: {
      1: { tags: ["TPS", "Action", "Shooter"] },
      4: { tags: ["Grand Strategy", "TPS"] },
      9: { tags: ["Adventure", "TPS", "Indie"] },
    },
  });
  render(<Host activeGroup={groupOne} view="games" />);

  await waitFor(() => {
    expect(screen.getByTestId("games-tag-picker")).toBeDefined();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  expect(screen.queryByTestId("filter-tag-option-Shooter")).toBeNull();
  fireEvent.change(screen.getByTestId("games-tag-picker"), { target: { value: "shoot" } });
  expect(screen.getByTestId("filter-tag-option-Shooter")).toBeDefined();
  expect(screen.queryByTestId("filter-tag-option-TPS")).toBeNull();

  fireEvent.click(screen.getByTestId("filter-tag-option-Shooter"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-selected-tag-Shooter").textContent).toContain("Shooter");
    expect(screen.getByTestId("filter-selected-tag-Shooter").textContent).toContain("×");
    expect(screen.getByTestId("filter-selected-tag-Shooter").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(
      screen
        .getByTestId("games-tag-picker")
        .compareDocumentPosition(screen.getByTestId("filter-selected-tag-Shooter")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
    expect(screen.queryByTestId("game-row-9")).toBeNull();
  });
  expect(screen.queryByTestId("filter-tag-Shooter")).toBeNull();

  fireEvent.click(screen.getByTestId("filter-mode-pvp"));
  await waitFor(() => {
    expect(screen.queryByTestId("game-row-1")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("filter-mode-pvp"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("filter-selected-tag-Shooter"));
  await waitFor(() => {
    expect(screen.queryByTestId("filter-selected-tag-Shooter")).toBeNull();
    expect(screen.getByTestId("game-row-4")).toBeDefined();
    expect(screen.getByTestId("game-row-9")).toBeDefined();
  });
});

test("Games selected tags disappear from the picker until they are removed", async () => {
  install({
    initialGameOverrides: {
      1: { tags: ["TPS", "Action", "Shooter"] },
      4: { tags: ["Grand Strategy", "TPS"] },
      9: { tags: ["Adventure", "TPS", "Indie"] },
    },
    initialCustomTags: { 1: { 9: ["optional-pvp"] } },
  });
  render(<Host activeGroup={groupOne} view="games" />);

  await waitFor(() => {
    expect(screen.getByTestId("games-tag-picker")).toBeDefined();
    expect(screen.getByTestId("filter-tag-TPS")).toBeDefined();
  });
  expect(screen.queryByTestId("filter-tag-option-Shooter")).toBeNull();
  expect(screen.queryByTestId("filter-tag-option-optional-pvp")).toBeNull();
  fireEvent.change(screen.getByTestId("games-tag-picker"), { target: { value: "shoot" } });
  expect(screen.getByTestId("filter-tag-option-Shooter")).toBeDefined();
  fireEvent.click(screen.getByTestId("filter-tag-TPS"));
  fireEvent.change(screen.getByTestId("games-tag-picker"), { target: { value: "tps" } });
  await waitFor(() => {
    expect(screen.queryByTestId("filter-tag-option-TPS")).toBeNull();
    expect(screen.getByTestId("filter-tag-TPS").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.change(screen.getByTestId("games-tag-picker"), { target: { value: "shoot" } });
  fireEvent.click(screen.getByTestId("filter-tag-option-Shooter"));
  await waitFor(() => {
    expect(screen.queryByTestId("filter-tag-option-Shooter")).toBeNull();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("filter-tag-TPS"));
  fireEvent.change(screen.getByTestId("games-tag-picker"), { target: { value: "tps" } });
  await waitFor(() => {
    expect(screen.getByTestId("filter-tag-option-TPS")).toBeDefined();
    expect(screen.getByTestId("filter-selected-tag-Shooter")).toBeDefined();
  });
});

test("Games Custom Tag shortcuts include this Group's Custom Tags outside the default visible pool", async () => {
  install({
    initialCustomTags: { 1: { 8: ["hidden-sp"] } },
  });
  render(<Host activeGroup={groupOne} view="games" />);

  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  expect(screen.queryByTestId("game-row-8")).toBeNull();
  expect(screen.getByTestId("filter-tag-hidden-sp")).toBeDefined();
  expect(screen.queryByTestId("filter-tag-Survival")).toBeNull();
});

test("remounting GamePoolWorkspace by Group id drops Custom Tag choices and filters", async () => {
  install({
    groups: twoGroups,
    initialCustomTags: { 1: { 1: ["optional-pvp"] } },
  });
  const { rerender } = render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("filter-tag-optional-pvp")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("filter-tag-optional-pvp"));
  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "helldivers" } });
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });

  rerender(<Host activeGroup={groupTwo} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("games-search")).toBeDefined();
  });
  expect((screen.getByTestId("games-search") as HTMLInputElement).value).toBe("");
  expect(screen.queryByTestId("filter-tag-optional-pvp")).toBeNull();
  expect(screen.getByTestId("game-row-1")).toBeDefined();
});

test("clicking a Games row opens Game detail without a routing Host", async () => {
  install();
  render(
    <GamePoolWorkspace
      activeGroup={groupOne}
      view="games"
      onNeedsInfoCountChange={() => undefined}
      onError={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("game-detail-back").textContent).toContain("Back to Games");
  expect(screen.queryByTestId("games-list")).toBeNull();
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("games-list")).toBeDefined();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
});

test("Back from Game detail keeps Games search and invokes the caller's onBack", async () => {
  install();
  let backed = false;
  render(
    <GamePoolWorkspace
      activeGroup={groupOne}
      view="games"
      onBack={() => {
        backed = true;
      }}
      onNeedsInfoCountChange={() => undefined}
      onError={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("games-search")).toBeDefined();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "hell" } });
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });
  fireEvent.click(screen.getByTestId("filter-status-unset"));
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.queryByTestId("games-search")).toBeNull();
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("games-search")).toBeDefined();
  });
  expect(backed).toBe(true);
  expect((screen.getByTestId("games-search") as HTMLInputElement).value).toBe("hell");
  expect(screen.getByTestId("filter-status-unset").getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByTestId("game-row-1")).toBeDefined();
});

test("caller Game id and Back label open Game detail from a non-Games list view", async () => {
  install();
  render(
    <GamePoolWorkspace
      activeGroup={groupOne}
      view="upcoming"
      gameId={1}
      backLabel="Back to Session Finder"
      onNeedsInfoCountChange={() => undefined}
      onError={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("game-detail-back").textContent).toContain("Back to Session Finder");
  expect(screen.queryByTestId("view-upcoming")).toBeNull();
  expect(screen.queryByTestId("games-list")).toBeNull();
});

test("Game detail shows thumbnail, description, and Steam page apart from Group properties", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
  });

  const info = screen.getByTestId("game-detail-info");
  const properties = screen.getByTestId("game-detail-properties");
  expect(info.contains(screen.getByTestId("game-detail-name"))).toBe(true);
  expect(info.contains(screen.getByTestId("game-detail-thumb"))).toBe(true);
  expect((screen.getByTestId("game-detail-thumb") as HTMLImageElement).src).toContain(
    "helldivers.jpg",
  );
  expect(screen.getByTestId("game-detail-description").textContent).toContain("Galaxy is at war");
  expect(screen.getByTestId("game-detail-release-date").textContent).toContain("8 Feb 2024");
  expect(screen.getByTestId("game-detail-developer").textContent).toContain(
    "Arrowhead Game Studios",
  );
  expect(screen.getByTestId("game-detail-publisher").textContent).toContain(
    "Sony Interactive Entertainment",
  );
  expect((screen.getByTestId("game-detail-steam") as HTMLAnchorElement).href).toBe(
    "https://store.steampowered.com/app/553850",
  );
  expect(info.contains(screen.getByTestId("game-detail-cap"))).toBe(true);
  expect(properties.contains(screen.getByTestId("group-status-backlog"))).toBe(true);
  expect(properties.contains(screen.getByTestId("standing-interest-keen"))).toBe(true);
  expect(properties.contains(screen.getByTestId("custom-tag-input"))).toBe(true);
  expect(
    screen.getByTestId("game-detail-back").compareDocumentPosition(info) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(info.compareDocumentPosition(properties) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("Game detail curates Group Status, Standing Interest, and Custom Tags", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
  });

  expect(screen.getByTestId("standing-interest-keen").className).toContain("interest-keen");
  expect(screen.getByTestId("standing-interest-okay").className).toContain("interest-okay");
  expect(screen.getByTestId("standing-interest-pass").className).toContain("interest-pass");

  fireEvent.click(screen.getByTestId("group-status-backlog"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Backlog");
  });
  fireEvent.click(screen.getByTestId("standing-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Keen");
  });
  fireEvent.change(screen.getByTestId("custom-tag-input"), { target: { value: "optional-pvp" } });
  fireEvent.click(screen.getByTestId("custom-tag-add"));
  await waitFor(() => {
    expect(screen.getByTestId("custom-tag-optional-pvp")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Backlog");
    expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
    expect(screen.getByTestId("game-row-1").textContent).toContain("optional-pvp");
  });

  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("group-status-unset")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("group-status-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Unset");
  });
  fireEvent.click(screen.getByTestId("standing-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Unset");
  });
  fireEvent.click(screen.getByTestId("custom-tag-optional-pvp"));
  await waitFor(() => {
    expect(screen.queryByTestId("custom-tag-optional-pvp")).toBeNull();
  });
});

test("Game detail shows source provenance, toggles manual Ownership, and refreshes metadata", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-source-PCGamingWiki").textContent).toContain("co-op 4");
  });
  expect(screen.getByTestId("game-source-PCGamingWiki").textContent).toContain("PCGamingWiki");
  expect(screen.getByTestId("game-detail-ownership").textContent).toContain("Mark owned");
  fireEvent.click(screen.getByTestId("game-detail-ownership"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-ownership").textContent).toContain(
      "Remove manual Ownership",
    );
  });
  fireEvent.click(screen.getByTestId("game-detail-ownership"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-ownership").textContent).toContain("Mark owned");
  });
  fireEvent.click(screen.getByTestId("refresh-metadata"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-cap").textContent).toContain("PCGamingWiki");
  });
});

test("Game detail saves and resets a Metadata Correction and can promote a single-player Game via a mod", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(screen.getByTestId("correction-form")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("correction-online-max"), { target: { value: "6" } });
  fireEvent.click(screen.getByTestId("correction-free-to-play"));
  fireEvent.click(screen.getByTestId("correction-friends-pass"));
  fireEvent.click(screen.getByTestId("save-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-cap").textContent).toContain("Metadata Correction");
  });
  expect(screen.getByTestId("game-detail-cap").textContent).toContain("6");
  expect(screen.getByTestId("correction-audit").textContent).toContain("Ada");
  expect(screen.getByTestId("badge-free-to-play")).toBeDefined();
  expect(screen.getByTestId("badge-friends-pass")).toBeDefined();
  fireEvent.click(screen.getByTestId("reset-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-cap").textContent).toContain("PCGamingWiki");
  });
  expect(screen.queryByTestId("correction-audit")).toBeNull();

  fireEvent.click(screen.getByTestId("game-detail-back"));
  fireEvent.click(screen.getByTestId("show-single-player"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-8")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-8"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("correction-multiplayer-via-mod"));
  fireEvent.change(screen.getByTestId("correction-online-coop-max"), { target: { value: "4" } });
  fireEvent.change(screen.getByTestId("correction-mod-note"), { target: { value: "Nitrox" } });
  fireEvent.click(screen.getByTestId("save-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("badge-mod")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-8").textContent).toContain("Mod");
  });
});

test("Upcoming lists expected dates and stage transitions and opens Game detail", async () => {
  const opened: Array<[number, number]> = [];
  install({
    initialGroupStatus: { 1: { 9: "backlog", 1: "watching" } },
  });
  render(
    <Host
      activeGroup={groupOne}
      view="upcoming"
      onOpenGame={(groupId, gameId) => {
        opened.push([groupId, gameId]);
      }}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("upcoming-row-9").textContent).toContain("Starminer");
  });
  expect(screen.getByTestId("upcoming-date-9").textContent).toContain("2027-06-01");
  expect(screen.getByTestId("upcoming-transition-9").textContent).toContain("Upcoming");
  expect(screen.getByTestId("upcoming-transition-9").textContent).toContain("Early Access");
  expect(screen.getByTestId("upcoming-row-1").textContent).toContain("Watching");

  fireEvent.click(screen.getByTestId("upcoming-row-9"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("Starminer");
  });
  expect(opened).toEqual([[1, 9]]);
});

test("Needs Info backfill updates the count, marks single-player, unchecks true flags, and clears drafts", async () => {
  install({
    initialGameOverrides: { 4: { freeToPlay: true, singleCopyFriendsPass: true } },
  });
  const { unmount } = render(<Host activeGroup={groupOne} view="needs-info" />);
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  expect(screen.queryByTestId("needs-info-row-1")).toBeNull();
  expect((screen.getByTestId("needs-info-free-to-play-4") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByTestId("needs-info-friends-pass-4") as HTMLInputElement).checked).toBe(true);

  fireEvent.click(screen.getByTestId("needs-info-free-to-play-4"));
  fireEvent.click(screen.getByTestId("needs-info-friends-pass-4"));
  fireEvent.change(screen.getByTestId("needs-info-online-max-4"), { target: { value: "abc" } });
  fireEvent.click(screen.getByTestId("needs-info-save-4"));
  await waitFor(() => {
    expect(correctionBodies.at(-1)).toMatchObject({
      freeToPlay: false,
      singleCopyFriendsPass: false,
    });
  });
  await waitFor(() => {
    expect((screen.getByTestId("needs-info-online-max-4") as HTMLInputElement).value).toBe("");
  });
  expect((screen.getByTestId("needs-info-free-to-play-4") as HTMLInputElement).checked).toBe(false);
  expect(screen.getByTestId("needs-info-count").textContent).toBe("1");

  fireEvent.change(screen.getByTestId("needs-info-online-max-4"), { target: { value: "4" } });
  fireEvent.click(screen.getByTestId("needs-info-save-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
    expect(screen.getByTestId("needs-info-count").textContent).toBe("0");
  });

  unmount();
  adapter?.restore();
  install();
  render(<Host activeGroup={groupOne} view="needs-info" />);
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("needs-info-single-player-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
    expect(screen.getByTestId("needs-info-count").textContent).toBe("0");
  });
});

test("Needs Info clears saved row drafts when a Game re-enters the queue after reset", async () => {
  install();
  const { rerender } = render(<Host activeGroup={groupOne} view="needs-info" />);
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("needs-info-online-max-4"), { target: { value: "4" } });
  fireEvent.click(screen.getByTestId("needs-info-save-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
    expect(screen.getByTestId("needs-info-count").textContent).toBe("0");
  });

  rerender(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-4"));
  await waitFor(() => {
    expect(screen.getByTestId("reset-correction")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("reset-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });

  rerender(<Host activeGroup={groupOne} view="needs-info" />);
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-online-max-4")).toBeDefined();
  });
  expect((screen.getByTestId("needs-info-online-max-4") as HTMLInputElement).value).toBe("");
});

function wrapFetch(
  installed: InstalledTestApiAdapter,
  wrap: (request: Request, next: typeof fetch) => Promise<Response>,
) {
  const previous = client.getConfig().fetch ?? fetch;
  client.setConfig({
    fetch: (async (input, init) => {
      const request =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input : String(input), init);
      return wrap(request, previous);
    }) as typeof fetch,
  });
  return installed;
}

test("late Group 1 Needs Info response does not overwrite Group 2 count after remount", async () => {
  const installed = install({
    groups: twoGroups,
    initialGroupStatus: { 2: { 4: "dismissed" } },
  });
  let releaseGroupOne: (() => void) | undefined;
  const groupOneGate = new Promise<void>((resolve) => {
    releaseGroupOne = resolve;
  });
  let groupOneNeedsInfoCalls = 0;
  let delayedReload = false;
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/api/groups/1/games" && url.searchParams.get("needsInfo") === "true") {
      groupOneNeedsInfoCalls += 1;
      if (groupOneNeedsInfoCalls > 1) {
        delayedReload = true;
        const response = await next(request);
        await groupOneGate;
        return response;
      }
    }
    return next(request);
  });

  const counts: number[] = [];
  const { rerender } = render(
    <GamePoolWorkspace
      key={1}
      activeGroup={groupOne}
      view="needs-info"
      onNeedsInfoCountChange={(count) => {
        counts.push(count);
      }}
      onError={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("needs-info-free-to-play-4"));
  fireEvent.click(screen.getByTestId("needs-info-save-4"));
  await waitFor(() => {
    expect(delayedReload).toBe(true);
  });

  rerender(
    <GamePoolWorkspace
      key={2}
      activeGroup={groupTwo}
      view="needs-info"
      onNeedsInfoCountChange={(count) => {
        counts.push(count);
      }}
      onError={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-empty")).toBeDefined();
  });
  expect(counts.at(-1)).toBe(0);

  releaseGroupOne?.();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  expect(counts.at(-1)).toBe(0);
  expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
});

test("failed Game row click reports onError and does not open the Game route", async () => {
  const installed = install();
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/api/groups/1/games/1") {
      return new Response(
        JSON.stringify({ title: "Not Found", status: 404, detail: "game missing" }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    return next(request);
  });
  const opened: Array<[number, number]> = [];
  const errors: Array<string | null> = [];
  render(
    <GamePoolWorkspace
      activeGroup={groupOne}
      view="games"
      onOpenGame={(groupId, gameId) => {
        opened.push([groupId, gameId]);
      }}
      onNeedsInfoCountChange={() => undefined}
      onError={(message) => {
        errors.push(message);
      }}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-1"));
  await waitFor(() => {
    expect(errors.at(-1)).toBe("game missing");
  });
  expect(opened).toEqual([]);
  expect(screen.queryByTestId("game-detail")).toBeNull();
});

test("failed Needs Info save keeps row drafts and mark single-player clears them on success", async () => {
  const installed = install();
  let failNextSave = true;
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "PUT" && url.pathname === "/api/groups/1/games/4/correction") {
      if (failNextSave) {
        failNextSave = false;
        return new Response(
          JSON.stringify({ title: "Bad Request", status: 400, detail: "invalid correction" }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
    }
    return next(request);
  });
  const { rerender } = render(<Host activeGroup={groupOne} view="needs-info" />);
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-row-4")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("needs-info-online-max-4"), { target: { value: "4" } });
  fireEvent.click(screen.getByTestId("needs-info-save-4"));
  await waitFor(() => {
    expect(screen.getByTestId("workspace-error").textContent).toBe("invalid correction");
  });
  expect((screen.getByTestId("needs-info-online-max-4") as HTMLInputElement).value).toBe("4");

  fireEvent.click(screen.getByTestId("needs-info-single-player-4"));
  await waitFor(() => {
    expect(screen.queryByTestId("needs-info-row-4")).toBeNull();
  });

  rerender(<Host activeGroup={groupOne} view="games" />);
  fireEvent.click(screen.getByTestId("show-single-player"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-4"));
  await waitFor(() => {
    expect(screen.getByTestId("reset-correction")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("reset-correction"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });
  rerender(<Host activeGroup={groupOne} view="needs-info" />);
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-online-max-4")).toBeDefined();
  });
  expect((screen.getByTestId("needs-info-online-max-4") as HTMLInputElement).value).toBe("");
});

test("inline parent callbacks do not reload Games or Needs Info in a loop", async () => {
  const installed = install();
  function InlineParent() {
    const [count, setCount] = useState<number | null>(null);
    const [ticks, setTicks] = useState(0);
    const [error, setError] = useState<string | null>(null);
    return (
      <>
        <p data-testid="inline-count">{count === null ? "" : String(count)}</p>
        <p data-testid="inline-ticks">{String(ticks)}</p>
        {error ? <p data-testid="inline-error">{error}</p> : null}
        <GamePoolWorkspace
          activeGroup={groupOne}
          view="games"
          onNeedsInfoCountChange={(next) => {
            setCount(next);
            setTicks((value) => value + 1);
          }}
          onError={(message) => {
            setError(message);
          }}
        />
      </>
    );
  }
  render(<InlineParent />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.getByTestId("inline-count").textContent).toBe("1");
  });
  const afterLoad = installed.requests.length;
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  expect(installed.requests.length).toBe(afterLoad);
});

test("late Metadata Correction reload keeps the newer Games search and stays on the list", async () => {
  const installed = install();
  let releaseSave: (() => void) | undefined;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  let heldSave = false;
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "PUT" && url.pathname === "/api/groups/1/games/4/correction") {
      heldSave = true;
      await saveGate;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-4"));
  await waitFor(() => {
    expect(screen.getByTestId("correction-form")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("correction-online-max"), { target: { value: "6" } });
  fireEvent.click(screen.getByTestId("save-correction"));
  await waitFor(() => {
    expect(heldSave).toBe(true);
  });
  fireEvent.click(screen.getByTestId("game-detail-back"));
  await waitFor(() => {
    expect(screen.getByTestId("games-list")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "hell" } });
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });

  releaseSave?.();
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("HELLDIVERS 2");
    expect(screen.queryByTestId("game-row-4")).toBeNull();
    expect(screen.queryByTestId("game-detail")).toBeNull();
  });
});

test("failed Game load still shows the caller's Back label", async () => {
  install();
  const previous = client.getConfig().fetch;
  client.setConfig({
    fetch: (async (input, init) => {
      const request =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input : String(input), init);
      if (request.method === "GET" && request.url.includes("/api/groups/1/games/999")) {
        return new Response(JSON.stringify({ title: "Not Found", detail: "game not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return (previous ?? fetch)(input, init);
    }) as typeof fetch,
  });
  const errors: Array<string | null> = [];
  let closed = false;
  try {
    render(
      <GamePoolWorkspace
        activeGroup={groupOne}
        view="games"
        gameId={999}
        backLabel="Back to Session Finder"
        onBack={() => {
          closed = true;
        }}
        onNeedsInfoCountChange={() => undefined}
        onError={(message) => {
          errors.push(message);
        }}
      />,
    );
    await waitFor(() => {
      expect(errors.at(-1)).toMatch(/not found|Could not load Game/i);
    });
    expect(screen.getByTestId("game-detail-back").textContent).toContain("Back to Session Finder");
    expect(screen.queryByRole("heading", { name: "Games" })).toBeNull();
    expect(screen.queryByTestId("games-list")).toBeNull();
    fireEvent.click(screen.getByTestId("game-detail-back"));
    expect(closed).toBe(true);
  } finally {
    client.setConfig({ fetch: previous });
  }
});

test("caller Game id opens Game detail and null closes it", async () => {
  install();
  const { rerender } = render(
    <GamePoolWorkspace
      activeGroup={groupOne}
      view="games"
      gameId={1}
      onNeedsInfoCountChange={() => undefined}
      onError={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("game-detail-name").textContent).toContain("HELLDIVERS 2");
  });
  rerender(
    <GamePoolWorkspace
      activeGroup={groupOne}
      view="games"
      gameId={null}
      onNeedsInfoCountChange={() => undefined}
      onError={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(screen.queryByTestId("game-detail")).toBeNull();
    expect(screen.getByTestId("games-list")).toBeDefined();
  });
});

test("Games list shows a loading indicator while fetching and searching", async () => {
  const installed = install();
  let releaseLoad: (() => void) | undefined;
  let loadGate = new Promise<void>((resolve) => {
    releaseLoad = resolve;
  });
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("needsInfo") !== "true"
    ) {
      await loadGate;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  expect(screen.getByTestId("games-loading").textContent).toContain("Loading Games");
  expect(screen.queryByTestId("games-empty")).toBeNull();
  releaseLoad?.();
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("games-loading")).toBeNull();
  });

  loadGate = new Promise<void>((resolve) => {
    releaseLoad = resolve;
  });
  fireEvent.change(screen.getByTestId("games-search"), { target: { value: "hell" } });
  await waitFor(() => {
    expect(screen.getByTestId("games-loading")).toBeDefined();
  });
  expect(screen.getByTestId("game-row-1")).toBeDefined();
  releaseLoad?.();
  await waitFor(() => {
    expect(screen.queryByTestId("games-loading")).toBeNull();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.queryByTestId("game-row-4")).toBeNull();
  });
});

test("Games rows show Keen, Okay, and Pass and hide Clear until Standing Interest is set", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  expect(screen.getByTestId("game-row-keen-1").textContent).toBe("Keen");
  expect(screen.getByTestId("game-row-okay-1").textContent).toBe("Okay");
  expect(screen.getByTestId("game-row-pass-1").textContent).toBe("Pass");
  expect(screen.queryByTestId("game-row-clear-interest-1")).toBeNull();
});

test("Games row Keen, Okay, and Pass set Standing Interest without opening Game detail", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });

  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
    expect(screen.getByTestId("game-row-keen-1").getAttribute("aria-pressed")).toBe("true");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
  expect(screen.getByTestId("game-row-clear-interest-1")).toBeDefined();

  fireEvent.click(screen.getByTestId("game-row-okay-4"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4").textContent).toContain("Okay");
    expect(screen.getByTestId("game-row-okay-4").getAttribute("aria-pressed")).toBe("true");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();

  fireEvent.click(screen.getByTestId("game-row-pass-9"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9").textContent).toContain("Pass");
    expect(screen.getByTestId("game-row-pass-9").getAttribute("aria-pressed")).toBe("true");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
});

test("prefers-reduced-motion removes a leaving Games row immediately", async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = ((query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion: reduce"),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    }) as MediaQueryList) as typeof window.matchMedia;
  try {
    install();
    render(<Host activeGroup={groupOne} view="games" />);
    await waitFor(() => {
      expect(screen.getByTestId("game-row-1")).toBeDefined();
    });
    fireEvent.click(screen.getByTestId("filter-interest-unset"));
    await waitFor(() => {
      expect(screen.getByTestId("game-row-1")).toBeDefined();
    });
    fireEvent.click(screen.getByTestId("game-row-keen-1"));
    await waitFor(() => {
      const row = screen.queryByTestId("game-row-1");
      expect(row === null || (row.textContent ?? "").includes("Keen")).toBe(true);
    });
    expect(screen.queryByTestId("game-row-1")).toBeNull();
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

test("marking Standing Interest removes a Game from the Unset-filtered list", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("filter-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("game-row-1")).toBeDefined();
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.queryByTestId("game-row-1")).toBeNull();
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
});

test("clicking a Games row still opens Game detail and keeps Group Status after marking interest", async () => {
  install({
    initialGroupStatus: { 1: { 9: "backlog" } },
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9").textContent).toContain("Backlog");
  });
  fireEvent.click(screen.getByTestId("game-row-keen-9"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-9").textContent).toContain("Keen");
    expect(screen.getByTestId("game-row-9").textContent).toContain("Backlog");
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();

  fireEvent.click(screen.getByTestId("game-row-9"));
  await waitFor(() => {
    expect(screen.getByTestId("game-detail")).toBeDefined();
    expect(screen.getByTestId("game-detail-name").textContent).toContain("Starminer");
    expect(screen.getByTestId("game-detail-status").textContent).toContain("Backlog");
    expect(screen.getByTestId("game-detail-interest").textContent).toContain("Keen");
  });
});

test("clicking the selected Games row Keen chip leaves Standing Interest set", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-keen-1").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
    expect(screen.getByTestId("game-row-keen-1").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("game-row-clear-interest-1")).toBeDefined();
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
});

test("Games row Clear returns Standing Interest to unset and then hides", async () => {
  install();
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-clear-interest-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-clear-interest-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).not.toContain("Keen");
    expect(screen.getByTestId("game-row-keen-1").getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("game-row-clear-interest-1")).toBeNull();
  });
  expect(screen.queryByTestId("game-detail")).toBeNull();
});

test("late Games pool reload keeps Unset count after a row save", async () => {
  const installed = install();
  let delayPool = false;
  let releasePool: (() => void) | undefined;
  const poolGate = new Promise<void>((resolve) => {
    releasePool = resolve;
  });
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("includeSinglePlayer") === "true" &&
      url.searchParams.get("showDismissed") === "true" &&
      delayPool
    ) {
      const response = await next(request);
      await poolGate;
      return response;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("3 unset");
  });
  delayPool = true;
  fireEvent.click(screen.getByTestId("show-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
    expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("2 unset");
  });
  releasePool?.();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("2 unset");
  expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
});

test("late Games row save keeps a Game on the list after filters change", async () => {
  const installed = install();
  let releaseSave: (() => void) | undefined;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  let heldSave = false;
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "PATCH" && url.pathname === "/api/groups/1/games/1/interest") {
      heldSave = true;
      await saveGate;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("filter-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(heldSave).toBe(true);
  });
  fireEvent.click(screen.getByTestId("filter-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  releaseSave?.();
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 220);
  });
  expect(screen.getByTestId("game-row-1")).toBeDefined();
  expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
  expect(screen.getByTestId("game-row-4")).toBeDefined();
});

test("two quick Games row interest clicks keep the latest Standing Interest", async () => {
  const installed = install();
  let releaseFirst: (() => void) | undefined;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let interestSaves = 0;
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "PATCH" && url.pathname === "/api/groups/1/games/1/interest") {
      interestSaves += 1;
      if (interestSaves === 1) {
        await firstGate;
      }
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(interestSaves).toBe(1);
  });
  fireEvent.click(screen.getByTestId("game-row-okay-1"));
  releaseFirst?.();
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Okay");
    expect(screen.getByTestId("game-row-okay-1").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("game-row-keen-1").getAttribute("aria-pressed")).toBe("false");
  });
});

test("failed Games pool reload keeps Unset count and tag chips", async () => {
  const installed = install();
  let failPool = false;
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("includeSinglePlayer") === "true" &&
      url.searchParams.get("showDismissed") === "true" &&
      failPool
    ) {
      return new Response(JSON.stringify({ title: "Error", detail: "pool unavailable" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("3 unset");
    expect(screen.getByTestId("filter-tag-TPS")).toBeDefined();
  });
  failPool = true;
  fireEvent.click(screen.getByTestId("show-dismissed"));
  await waitFor(() => {
    expect(screen.getByTestId("workspace-error").textContent).toBe("pool unavailable");
  });
  expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("3 unset");
  expect(screen.getByTestId("filter-tag-TPS")).toBeDefined();
});

test("failed Games fetch clears the loading indicator", async () => {
  const installed = install();
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("needsInfo") !== "true"
    ) {
      return new Response(JSON.stringify({ title: "Error", detail: "games unavailable" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    return next(request);
  });
  const errors: Array<string | null> = [];
  render(
    <GamePoolWorkspace
      activeGroup={groupOne}
      view="games"
      onNeedsInfoCountChange={() => undefined}
      onError={(message) => {
        errors.push(message);
      }}
    />,
  );
  await waitFor(() => {
    expect(errors.at(-1)).toBe("games unavailable");
  });
  expect(screen.queryByTestId("games-loading")).toBeNull();
  expect(screen.getByTestId("games-empty")).toBeDefined();
});

test("marking a Game before the first pool load finishes keeps Unset count and tag chips", async () => {
  const installed = install();
  let releasePool: (() => void) | undefined;
  const poolGate = new Promise<void>((resolve) => {
    releasePool = resolve;
  });
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("includeSinglePlayer") === "true" &&
      url.searchParams.get("showDismissed") === "true"
    ) {
      const response = await next(request);
      await poolGate;
      return response;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
  });
  releasePool?.();
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset-count").textContent).toBe("2 unset");
    expect(screen.getByTestId("filter-tag-TPS")).toBeDefined();
  });
});

test("late Unset list reload does not restore a Game marked while that list was loading", async () => {
  const installed = install();
  let holdUnsetList = false;
  let releaseUnsetList: (() => void) | undefined;
  const unsetListGate = new Promise<void>((resolve) => {
    releaseUnsetList = resolve;
  });
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("interest") === "unset" &&
      holdUnsetList
    ) {
      const response = await next(request);
      await unsetListGate;
      return response;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  holdUnsetList = true;
  fireEvent.click(screen.getByTestId("filter-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(screen.queryByTestId("game-row-1")).toBeNull();
  });
  releaseUnsetList?.();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  expect(screen.queryByTestId("game-row-1")).toBeNull();
});

test("late Keen list reload keeps a Game marked while that list was loading", async () => {
  const installed = install({
    initialStandingInterest: { 1: { 1: "keen" } },
  });
  let holdKeenList = false;
  let releaseKeenList: (() => void) | undefined;
  const keenListGate = new Promise<void>((resolve) => {
    releaseKeenList = resolve;
  });
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("interest") === "keen" &&
      holdKeenList
    ) {
      const response = await next(request);
      await keenListGate;
      return response;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  holdKeenList = true;
  fireEvent.click(screen.getByTestId("filter-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-keen").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("game-row-keen-4"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4").textContent).toContain("Keen");
  });
  releaseKeenList?.();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  expect(screen.getByTestId("game-row-4")).toBeDefined();
  expect(screen.getByTestId("game-row-4").textContent).toContain("Keen");
  expect(screen.getByTestId("game-row-1")).toBeDefined();
});

test("a Keen save that finishes after a late Keen list still shows the marked Game", async () => {
  const installed = install({
    initialStandingInterest: { 1: { 1: "keen" } },
  });
  let holdKeenList = false;
  let holdSave = false;
  let releaseKeenList: (() => void) | undefined;
  let releaseSave: (() => void) | undefined;
  const keenListGate = new Promise<void>((resolve) => {
    releaseKeenList = resolve;
  });
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("interest") === "keen" &&
      holdKeenList
    ) {
      const response = await next(request);
      await keenListGate;
      return response;
    }
    if (
      request.method === "PATCH" &&
      url.pathname === "/api/groups/1/games/4/interest" &&
      holdSave
    ) {
      await saveGate;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
  });
  holdKeenList = true;
  holdSave = true;
  fireEvent.click(screen.getByTestId("filter-interest-keen"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-keen").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("game-row-keen-4"));
  releaseKeenList?.();
  await waitFor(() => {
    expect(screen.queryByTestId("game-row-4")).toBeNull();
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  releaseSave?.();
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4")).toBeDefined();
    expect(screen.getByTestId("game-row-4").textContent).toContain("Keen");
  });
  expect(screen.getByTestId("game-row-1")).toBeDefined();
});

test("late Unset list reload shows a Game cleared while that list was loading", async () => {
  const installed = install({
    initialStandingInterest: { 1: { 4: "keen" } },
  });
  let holdUnsetList = false;
  let releaseUnsetList: (() => void) | undefined;
  const unsetListGate = new Promise<void>((resolve) => {
    releaseUnsetList = resolve;
  });
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/api/groups/1/games" &&
      url.searchParams.get("interest") === "unset" &&
      holdUnsetList
    ) {
      const response = await next(request);
      await unsetListGate;
      return response;
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4").textContent).toContain("Keen");
  });
  holdUnsetList = true;
  fireEvent.click(screen.getByTestId("filter-interest-unset"));
  await waitFor(() => {
    expect(screen.getByTestId("filter-interest-unset").getAttribute("aria-pressed")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("game-row-clear-interest-4"));
  await waitFor(() => {
    expect(screen.getByTestId("game-row-4").textContent).not.toContain("Keen");
  });
  releaseUnsetList?.();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  expect(screen.getByTestId("game-row-4")).toBeDefined();
  expect(screen.getByTestId("game-row-4").textContent).not.toContain("Keen");
});

test("a failed second interest click keeps the successful first Standing Interest", async () => {
  const installed = install();
  let releaseFirst: (() => void) | undefined;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let interestSaves = 0;
  wrapFetch(installed, async (request, next) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "PATCH" && url.pathname === "/api/groups/1/games/1/interest") {
      interestSaves += 1;
      if (interestSaves === 1) {
        await firstGate;
        return next(request);
      }
      return new Response(JSON.stringify({ title: "Error", detail: "save failed" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    return next(request);
  });
  render(<Host activeGroup={groupOne} view="games" />);
  await waitFor(() => {
    expect(screen.getByTestId("game-row-1")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("game-row-keen-1"));
  await waitFor(() => {
    expect(interestSaves).toBe(1);
  });
  fireEvent.click(screen.getByTestId("game-row-okay-1"));
  releaseFirst?.();
  await waitFor(() => {
    expect(screen.getByTestId("workspace-error").textContent).toBe("save failed");
  });
  expect(screen.getByTestId("game-row-1").textContent).toContain("Keen");
  expect(screen.getByTestId("game-row-keen-1").getAttribute("aria-pressed")).toBe("true");
});
