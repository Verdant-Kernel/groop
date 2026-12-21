import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCallback, useEffect, useState } from "react";
import { client } from "../api/client";
import { getGroup, getPlatformStatus, listGroups } from "../api/gen/sdk.gen";
import type {
  GroupDetailBody,
  GroupListItem,
  PlatformStatusBody,
  UserBody,
} from "../api/gen/types.gen";
import {
  ada,
  blake,
  casey,
  drew,
  installTestApiAdapter,
  type InstalledTestApiAdapter,
  type TestApiSeedOptions,
  type TestGroup,
} from "../test/api-adapter";
import { SettingsWorkspace, type SettingsClipboard, type SettingsClock } from "./SettingsWorkspace";

let adapter: InstalledTestApiAdapter | undefined;

afterEach(() => {
  cleanup();
  adapter?.restore();
  adapter = undefined;
});

type FakeClock = SettingsClock & { advance: (ms: number) => void };

function createFakeClock(start = Date.parse("2026-12-21T12:00:00.000Z")): FakeClock {
  let current = start;
  let nextId = 1;
  const timers = new Map<number, { due: number; callback: () => void }>();
  return {
    now: () => current,
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { due: current + ms, callback });
      return id;
    },
    clearTimeout(id) {
      timers.delete(Number(id));
    },
    advance(ms) {
      current += ms;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.due <= current)
        .sort((left, right) => left[1].due - right[1].due);
      for (const [id, timer] of due) {
        if (!timers.has(id)) {
          continue;
        }
        timers.delete(id);
        timer.callback();
      }
    },
  };
}

function createFakeClipboard(options?: { reject?: boolean }): SettingsClipboard & {
  writes: string[];
} {
  const writes: string[] = [];
  return {
    writes,
    async writeText(text: string) {
      if (options?.reject) {
        throw new Error("denied");
      }
      writes.push(text);
    },
  };
}

const defaultGroup: TestGroup = {
  id: 1,
  name: "Dev Group",
  membersCanInvite: false,
  inviteToken: "dev-invite",
  members: [
    { id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" },
    { id: 2, email: "blake@localhost", displayName: "Blake", role: "member" },
    { id: 3, email: "casey@localhost", displayName: "Casey", role: "member" },
  ],
};

const weekendGroup: TestGroup = {
  id: 2,
  name: "Weekend",
  membersCanInvite: false,
  inviteToken: "weekend",
  members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
};

function listItem(group: TestGroup, userId: number): GroupListItem {
  const member = group.members.find((item) => item.id === userId);
  return {
    id: group.id,
    name: group.name,
    role: member?.role ?? "member",
    membersCanInvite: group.membersCanInvite,
  };
}

function detailFor(group: TestGroup, userId: number): GroupDetailBody {
  const member = group.members.find((item) => item.id === userId);
  return {
    id: group.id,
    name: group.name,
    role: member?.role ?? "member",
    membersCanInvite: group.membersCanInvite,
    members: group.members,
  };
}

async function loadShell(groupId: number | null) {
  const groups = await listGroups();
  const platform = await getPlatformStatus();
  const activeGroup =
    groupId == null ? null : ((groups.data ?? []).find((group) => group.id === groupId) ?? null);
  const groupDetail =
    groupId == null ? null : ((await getGroup({ path: { id: groupId } })).data ?? null);
  return {
    activeGroup,
    groupDetail,
    platformStatus: platform.data ?? null,
  };
}

type HarnessProps = {
  user?: UserBody;
  groupId?: number | null;
  clock: FakeClock;
  clipboard?: SettingsClipboard;
  devMode?: boolean;
  providers?: string[];
  linkStatus?: string | null;
  linkError?: string | null;
  onError?: (message: string | null) => void;
  onGroupUpdated?: () => void;
  onGroupRemoved?: () => void;
  onPlatformChanged?: () => void;
  onOwnershipChanged?: () => void;
};

function SettingsHarness({
  user = ada,
  groupId = 1,
  clock,
  clipboard,
  devMode = true,
  providers = ["google", "discord"],
  linkStatus = null,
  linkError = null,
  onError,
  onGroupUpdated,
  onGroupRemoved,
  onPlatformChanged,
  onOwnershipChanged,
}: HarnessProps) {
  const [activeGroup, setActiveGroup] = useState<GroupListItem | null>(null);
  const [groupDetail, setGroupDetail] = useState<GroupDetailBody | null>(null);
  const [platformStatus, setPlatformStatus] = useState<PlatformStatusBody | null>(null);
  const [ready, setReady] = useState(false);

  const refreshGroup = useCallback(async () => {
    if (groupId == null) {
      setActiveGroup(null);
      setGroupDetail(null);
      onGroupUpdated?.();
      return;
    }
    const shell = await loadShell(groupId);
    setActiveGroup(shell.activeGroup);
    setGroupDetail(shell.groupDetail);
    onGroupUpdated?.();
  }, [groupId, onGroupUpdated]);

  const refreshPlatform = useCallback(async () => {
    const platform = await getPlatformStatus();
    setPlatformStatus(platform.data ?? null);
    onPlatformChanged?.();
  }, [onPlatformChanged]);

  const refreshRemoved = useCallback(async () => {
    onGroupRemoved?.();
    const groups = await listGroups();
    const next = (groups.data ?? [])[0] ?? null;
    setActiveGroup(next);
    if (next) {
      const detail = await getGroup({ path: { id: next.id } });
      setGroupDetail(detail.data ?? null);
    } else {
      setGroupDetail(null);
    }
  }, [onGroupRemoved]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadShell(groupId), getPlatformStatus()]).then(([shell, platform]) => {
      if (cancelled) {
        return;
      }
      setActiveGroup(shell.activeGroup);
      setGroupDetail(shell.groupDetail);
      setPlatformStatus(platform.data ?? shell.platformStatus);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [groupId]);

  if (!ready) {
    return null;
  }

  return (
    <SettingsWorkspace
      key={activeGroup?.id ?? "no-group"}
      user={user}
      providers={providers}
      devMode={devMode}
      activeGroup={activeGroup}
      groupDetail={groupDetail}
      platformStatus={platformStatus}
      linkStatus={linkStatus}
      linkError={linkError}
      onGroupUpdated={refreshGroup}
      onGroupRemoved={refreshRemoved}
      onPlatformChanged={refreshPlatform}
      onOwnershipChanged={() => {
        onOwnershipChanged?.();
      }}
      onError={onError ?? (() => undefined)}
      clock={clock}
      clipboard={clipboard}
    />
  );
}

function seed(options?: TestApiSeedOptions, clock?: FakeClock) {
  adapter = installTestApiAdapter({
    signedIn: ada,
    now: clock ? () => clock.now() : undefined,
    ...options,
  });
}

async function renderSettings(options: HarnessProps) {
  render(<SettingsHarness {...options} />);
  await waitFor(() => {
    expect(screen.getByTestId("profile-settings")).toBeDefined();
  });
}

function delayFirstRequest(match: (method: string, path: string) => boolean) {
  const inner = client.getConfig().fetch;
  if (!inner) {
    throw new Error("missing fetch");
  }
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  let notifyDelivered!: () => void;
  const delivered = new Promise<void>((resolve) => {
    notifyDelivered = resolve;
  });
  let used = false;
  client.setConfig({
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input : String(input), init);
      const url = new URL(request.url, "http://localhost");
      const response = await inner(input, init);
      if (!used && match(request.method.toUpperCase(), url.pathname)) {
        used = true;
        notifyStarted();
        await blocked;
        notifyDelivered();
      }
      return response;
    }) as typeof fetch,
  });
  return { started, delivered, release };
}

test("Settings workspace lazily fetches Invite Link and Ownership on mount", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock, clipboard: createFakeClipboard() });

  await waitFor(() => {
    expect(screen.getByTestId("invite-link")).toBeDefined();
  });
  expect(adapter?.requests.map((request) => `${request.method} ${request.path}`)).toEqual(
    expect.arrayContaining(["GET /api/groups/1/invite", "GET /api/me/ownership"]),
  );
  expect(screen.getByTestId("invite-link").getAttribute("href")).toContain("/invite/dev-invite");
  expect(screen.getByTestId("ownership-game-1")).toBeDefined();
});

test("Group Settings lists recent Play Log entries", async () => {
  const clock = createFakeClock();
  seed(
    {
      signedIn: ada,
      initialPlayLogs: {
        1: [
          {
            id: 1,
            gameId: 1,
            gameName: "HELLDIVERS 2",
            playedAt: "2026-12-21T18:30:00.000Z",
            memberIds: [1, 2],
            memberNames: ["Ada", "Blake"],
          },
        ],
      },
    },
    clock,
  );
  await renderSettings({ user: ada, clock });
  await waitFor(() => {
    expect(screen.getByTestId("play-log").textContent).toContain("HELLDIVERS 2");
    expect(screen.getByTestId("play-log").textContent).toContain("Ada");
    expect(screen.getByTestId("play-log").textContent).toContain("Blake");
  });
});

test("Invite Link 403 for a Member without invite rights stays silent", async () => {
  const clock = createFakeClock();
  const errors: Array<string | null> = [];
  seed({ signedIn: blake }, clock);
  await renderSettings({
    user: blake,
    clock,
    clipboard: createFakeClipboard(),
    onError: (message) => {
      errors.push(message);
    },
  });

  await waitFor(() => {
    expect(screen.getByTestId("group-settings").textContent).toContain(
      "Invite Link is limited to Owners.",
    );
  });
  expect(screen.queryByTestId("invite-link")).toBeNull();
  expect(errors.filter((message) => message != null)).toEqual([]);
  expect(screen.queryByTestId("delete-group")).toBeNull();
});

test("non-403 Invite Link failure is forwarded to onError", async () => {
  const clock = createFakeClock();
  const errors: Array<string | null> = [];
  seed({ signedIn: drew }, clock);
  const platform = await getPlatformStatus();
  render(
    <SettingsWorkspace
      user={drew}
      providers={["google", "discord"]}
      devMode
      activeGroup={listItem(defaultGroup, drew.id)}
      groupDetail={detailFor(defaultGroup, drew.id)}
      platformStatus={platform.data ?? null}
      linkStatus={null}
      linkError={null}
      onGroupUpdated={() => undefined}
      onGroupRemoved={() => undefined}
      onPlatformChanged={() => undefined}
      onOwnershipChanged={() => undefined}
      onError={(message) => {
        errors.push(message);
      }}
      clock={clock}
      clipboard={createFakeClipboard()}
    />,
  );

  await waitFor(() => {
    expect(errors.some((message) => message != null)).toBe(true);
  });
  expect(errors.some((message) => (message ?? "").includes("group not found"))).toBe(true);
});

test("a Member who can retrieve the Invite Link can copy it", async () => {
  const clock = createFakeClock();
  const clipboard = createFakeClipboard();
  seed(
    {
      signedIn: blake,
      groups: [
        { ...defaultGroup, membersCanInvite: true, members: defaultGroup.members.slice(0, 2) },
      ],
    },
    clock,
  );
  await renderSettings({ user: blake, clock, clipboard });

  await waitFor(() => {
    expect(screen.getByTestId("invite-link").getAttribute("href")).toContain("/invite/dev-invite");
  });
  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link-status").textContent).toBe("Invite Link copied");
  });
  expect(clipboard.writes[0]).toContain("/invite/dev-invite");
  expect(screen.queryByTestId("delete-group")).toBeNull();
});

test("Copy Invite Link shows Copied then resets after the clock advances 1500ms", async () => {
  const clock = createFakeClock();
  const clipboard = createFakeClipboard();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock, clipboard });

  await waitFor(() => {
    expect(screen.getByTestId("copy-invite-link")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copied");
  });
  expect(screen.getByTestId("invite-link-status").textContent).toBe("Invite Link copied");
  act(() => {
    clock.advance(1500);
  });
  expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copy Invite Link");
  expect(screen.getByTestId("copy-invite-link").textContent).not.toContain("Copied");
});

test("clipboard rejection shows the manual-copy fallback", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock, clipboard: createFakeClipboard({ reject: true }) });

  await waitFor(() => {
    expect(screen.getByTestId("copy-invite-link")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link-status").textContent).toBe(
      "Could not copy Invite Link. Copy it manually from the link above.",
    );
  });
  expect(screen.getByTestId("invite-link-status").getAttribute("role")).toBe("alert");
  expect(screen.getByTestId("copy-invite-link").textContent).not.toContain("Copied");
});

test("Copy Invite Link without an injected clipboard settles without throwing", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock });

  await waitFor(() => {
    expect(screen.getByTestId("copy-invite-link")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link-status")).toBeDefined();
  });
  const status = screen.getByTestId("invite-link-status").textContent;
  expect(
    status === "Invite Link copied" ||
      status === "Could not copy Invite Link. Copy it manually from the link above.",
  ).toBe(true);
});

test("Rotate Invite Link clears Copied and updates the link", async () => {
  const clock = createFakeClock();
  const clipboard = createFakeClipboard();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock, clipboard });

  await waitFor(() => {
    expect(screen.getByTestId("copy-invite-link")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("copy-invite-link"));
  await waitFor(() => {
    expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copied");
  });
  fireEvent.click(screen.getByTestId("rotate-invite"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link").textContent).toContain("/invite/dev-invite-rotated");
  });
  expect(screen.getByTestId("copy-invite-link").textContent).toContain("Copy Invite Link");
  expect(screen.getByTestId("copy-invite-link").textContent).not.toContain("Copied");
});

test("renaming a Group saves and reports Group renamed", async () => {
  const clock = createFakeClock();
  const updated: number[] = [];
  seed({ signedIn: ada }, clock);
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    onGroupUpdated: () => {
      updated.push(1);
    },
  });

  await waitFor(() => {
    expect(screen.getByTestId("group-name")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("group-name"), { target: { value: "Renamed Group" } });
  fireEvent.click(screen.getByTestId("rename-group"));
  await waitFor(() => {
    expect(screen.getByTestId("rename-status").textContent).toBe("Group renamed");
  });
  expect(updated.length).toBeGreaterThan(0);
  expect((screen.getByTestId("group-name") as HTMLInputElement).value).toBe("Renamed Group");
});

test("Rename with an unchanged Group name does nothing", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock, clipboard: createFakeClipboard() });

  await waitFor(() => {
    expect(screen.getByTestId("group-name")).toBeDefined();
  });
  const before = adapter?.requests.length ?? 0;
  fireEvent.click(screen.getByTestId("rename-group"));
  await waitFor(() => {
    expect(screen.getByTestId("group-name")).toBeDefined();
  });
  expect(screen.queryByTestId("rename-status")).toBeNull();
  expect(
    (adapter?.requests ?? []).slice(before).some((request) => request.method === "PATCH"),
  ).toBe(false);
});

test("groupDetail name arriving after mount fills the rename field", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  const shell = await loadShell(1);
  const { rerender } = render(
    <SettingsWorkspace
      user={ada}
      providers={["google", "discord"]}
      devMode
      activeGroup={shell.activeGroup}
      groupDetail={null}
      platformStatus={shell.platformStatus}
      linkStatus={null}
      linkError={null}
      onGroupUpdated={() => undefined}
      onGroupRemoved={() => undefined}
      onPlatformChanged={() => undefined}
      onOwnershipChanged={() => undefined}
      onError={() => undefined}
      clock={clock}
      clipboard={createFakeClipboard()}
    />,
  );
  expect(screen.getByTestId("group-settings-empty")).toBeDefined();
  rerender(
    <SettingsWorkspace
      user={ada}
      providers={["google", "discord"]}
      devMode
      activeGroup={shell.activeGroup}
      groupDetail={shell.groupDetail}
      platformStatus={shell.platformStatus}
      linkStatus={null}
      linkError={null}
      onGroupUpdated={() => undefined}
      onGroupRemoved={() => undefined}
      onPlatformChanged={() => undefined}
      onOwnershipChanged={() => undefined}
      onError={() => undefined}
      clock={clock}
      clipboard={createFakeClipboard()}
    />,
  );
  await waitFor(() => {
    expect((screen.getByTestId("group-name") as HTMLInputElement).value).toBe("Dev Group");
  });
  fireEvent.change(screen.getByTestId("group-name"), { target: { value: "Typing…" } });
  rerender(
    <SettingsWorkspace
      user={ada}
      providers={["google", "discord"]}
      devMode
      activeGroup={shell.activeGroup}
      groupDetail={shell.groupDetail}
      platformStatus={shell.platformStatus}
      linkStatus={null}
      linkError={null}
      onGroupUpdated={() => undefined}
      onGroupRemoved={() => undefined}
      onPlatformChanged={() => undefined}
      onOwnershipChanged={() => undefined}
      onError={() => undefined}
      clock={clock}
      clipboard={createFakeClipboard()}
    />,
  );
  expect((screen.getByTestId("group-name") as HTMLInputElement).value).toBe("Typing…");
});

test("Owner can toggle Member invites, promote, demote, and remove a Member", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock, clipboard: createFakeClipboard() });

  await waitFor(() => {
    expect(screen.getByTestId("members-can-invite").getAttribute("aria-checked")).toBe("false");
  });
  fireEvent.click(screen.getByTestId("members-can-invite"));
  await waitFor(() => {
    expect(screen.getByTestId("members-can-invite").getAttribute("aria-checked")).toBe("true");
  });
  fireEvent.click(screen.getByTestId("promote-member-2"));
  await waitFor(() => {
    expect(screen.getByTestId("member-role-2").textContent).toContain("Owner");
  });
  fireEvent.click(screen.getByTestId("demote-member-2"));
  await waitFor(() => {
    expect(screen.getByTestId("member-role-2").textContent).toContain("Member");
  });
  fireEvent.click(screen.getByTestId("remove-member-3"));
  await waitFor(() => {
    expect(screen.queryByTestId("member-3")).toBeNull();
  });
});

test("sole Owner leave reports the last Owner conflict via onError", async () => {
  const clock = createFakeClock();
  const errors: Array<string | null> = [];
  seed(
    {
      signedIn: ada,
      groups: [
        {
          id: 1,
          name: "Solo",
          membersCanInvite: false,
          inviteToken: "solo",
          members: [{ id: 1, email: "ada@localhost", displayName: "Ada", role: "owner" }],
        },
      ],
    },
    clock,
  );
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    onError: (message) => {
      errors.push(message);
    },
  });

  await waitFor(() => {
    expect(screen.getByTestId("leave-group")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("leave-group"));
  await waitFor(() => {
    expect(errors.some((message) => (message ?? "").includes("last Owner"))).toBe(true);
  });
  expect(screen.getByTestId("group-settings")).toBeDefined();
});

test("Delete Group confirmation focuses Cancel, Escape cancels, and confirm removes the Group", async () => {
  const clock = createFakeClock();
  const removed: number[] = [];
  seed({ signedIn: ada }, clock);
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    onGroupRemoved: () => {
      removed.push(1);
    },
  });

  await waitFor(() => {
    expect(screen.getByTestId("delete-group").className).toContain("danger");
  });
  fireEvent.click(screen.getByTestId("delete-group"));
  expect(screen.getByTestId("delete-group-confirm").textContent).toContain(
    "Delete this Group? This cannot be undone.",
  );
  expect(document.activeElement).toBe(screen.getByTestId("cancel-delete-group"));
  fireEvent.click(screen.getByTestId("cancel-delete-group"));
  expect(screen.queryByTestId("delete-group-confirm")).toBeNull();

  fireEvent.click(screen.getByTestId("delete-group"));
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => {
    expect(screen.queryByTestId("delete-group-confirm")).toBeNull();
  });

  fireEvent.click(screen.getByTestId("delete-group"));
  fireEvent.click(screen.getByTestId("confirm-delete-group"));
  await waitFor(() => {
    expect(removed.length).toBeGreaterThan(0);
  });
  await waitFor(() => {
    expect(screen.getByTestId("group-settings-empty")).toBeDefined();
  });
});

test("remounting with a new Group key clears an open Delete confirmation", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada, groups: [defaultGroup, weekendGroup] }, clock);
  const first = await loadShell(1);
  const second = await loadShell(2);
  const shared = {
    user: ada,
    providers: ["google", "discord"],
    devMode: true,
    platformStatus: first.platformStatus,
    linkStatus: null,
    linkError: null,
    onGroupUpdated: () => undefined,
    onGroupRemoved: () => undefined,
    onPlatformChanged: () => undefined,
    onOwnershipChanged: () => undefined,
    onError: () => undefined,
    clock,
    clipboard: createFakeClipboard(),
  };
  const { rerender } = render(
    <SettingsWorkspace
      key={first.activeGroup?.id ?? "no-group"}
      {...shared}
      activeGroup={first.activeGroup}
      groupDetail={first.groupDetail}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("delete-group")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("delete-group"));
  expect(screen.getByTestId("delete-group-confirm")).toBeDefined();

  rerender(
    <SettingsWorkspace
      key={second.activeGroup?.id ?? "no-group"}
      {...shared}
      activeGroup={second.activeGroup}
      groupDetail={second.groupDetail}
    />,
  );
  await waitFor(() => {
    expect(screen.getByTestId("group-name")).toBeDefined();
  });
  expect(screen.queryByTestId("delete-group-confirm")).toBeNull();
  expect(screen.getByTestId("delete-group")).toBeDefined();
});

test("Profile Settings shows linked providers and Link actions for the rest", async () => {
  const clock = createFakeClock();
  seed({ signedIn: { ...ada, providers: ["google"] } }, clock);
  await renderSettings({
    user: { ...ada, providers: ["google"] },
    clock,
    clipboard: createFakeClipboard(),
  });

  expect(screen.getByTestId("linked-provider-google")).toBeDefined();
  expect(screen.queryByTestId("link-provider-google")).toBeNull();
  const linkDiscord = screen.getByTestId("link-provider-discord");
  expect(linkDiscord.getAttribute("href")).toBe("/api/auth/discord/link");
  expect(linkDiscord.textContent).toContain("Link Discord");
});

test("Profile Settings shows OAuth linkStatus and linkError banners", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    linkStatus: "Discord linked",
    linkError: "Discord is already linked to another User",
  });

  expect(screen.getByTestId("profile-link-status").textContent).toBe("Discord linked");
  expect(screen.getByTestId("profile-link-error").textContent).toContain("already linked");
});

test("dev Mode Connect Steam imports Ownership and starts the cooldown", async () => {
  const clock = createFakeClock();
  const platformChanged: number[] = [];
  seed({ signedIn: ada }, clock);
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    onPlatformChanged: () => {
      platformChanged.push(1);
    },
  });

  await waitFor(() => {
    expect(screen.getByTestId("steam-sync-status").textContent).toContain("Not connected");
  });
  fireEvent.click(screen.getByTestId("connect-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("steam-external-id").textContent).toBe("76561198000000001");
  });
  expect(screen.getByTestId("steam-sync-status").textContent).toContain("2 Games");
  expect(screen.getByTestId("steam-cooldown")).toBeDefined();
  expect(screen.getByTestId("sync-steam").hasAttribute("disabled")).toBe(true);
  expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Steam");
  expect(platformChanged.length).toBeGreaterThan(0);
});

test("production Connect Steam links to the OpenID start endpoint", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada, steamConfigured: true }, clock);
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    devMode: false,
  });

  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  expect(screen.getByTestId("connect-steam").getAttribute("href")).toBe(
    "/api/platform/steam/start",
  );
});

test("unconfigured Steam shows the server notice", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada, steamConfigured: false }, clock);
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    devMode: false,
  });

  await waitFor(() => {
    expect(screen.getByTestId("steam-unconfigured").textContent).toContain(
      "Steam integration is not configured on this server.",
    );
  });
});

test("private Steam library shows the actionable warning", async () => {
  const clock = createFakeClock();
  seed({ signedIn: casey }, clock);
  await renderSettings({ user: casey, clock, clipboard: createFakeClipboard() });

  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("connect-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("steam-privacy-warning")).toBeDefined();
  });
  expect(screen.getByTestId("steam-sync-status").textContent).toContain("Private library");
  expect(screen.getByTestId("steam-privacy-warning").textContent).toContain("Game details");
});

test("Steam cooldown expires after a deterministic clock advance and Sync now refreshes Ownership", async () => {
  const clock = createFakeClock();
  const frozen = clock.now();
  seed(
    {
      signedIn: ada,
      initialSteam: {
        1: {
          externalId: "76561198000000001",
          displayName: "Ada",
          lastSyncedAt: new Date(frozen - 60_000).toISOString(),
          lastSyncStatus: "ok",
          privacyWarning: false,
          nextSyncAt: new Date(frozen + 250).toISOString(),
        },
      },
      initialSteamOwnership: { 1: [1] },
      onSyncGames: [1, 2, 3],
    },
    clock,
  );
  await renderSettings({ clock, clipboard: createFakeClipboard() });

  await waitFor(() => {
    expect(screen.getByTestId("sync-steam").hasAttribute("disabled")).toBe(true);
  });
  expect(screen.getByTestId("steam-cooldown")).toBeDefined();
  act(() => {
    clock.advance(275);
  });
  await waitFor(() => {
    expect(screen.getByTestId("sync-steam").hasAttribute("disabled")).toBe(false);
  });
  fireEvent.click(screen.getByTestId("sync-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("steam-sync-status").textContent).toContain("3 Games");
  });
  expect(screen.getByTestId("ownership-sources-3").textContent).toContain("Steam");
});

test("manual Ownership search filters Games and add/remove survives Steam unlinking", async () => {
  const clock = createFakeClock();
  const ownershipChanged: number[] = [];
  const platformChanged: number[] = [];
  seed(
    {
      signedIn: ada,
      extraKnownGames: Array.from({ length: 50 }, (_, index) => ({
        gameId: index + 4,
        steamAppId: 1000 + index,
        name: `Catalog Game ${index + 4}`,
      })),
    },
    clock,
  );
  await renderSettings({
    clock,
    clipboard: createFakeClipboard(),
    onOwnershipChanged: () => {
      ownershipChanged.push(1);
    },
    onPlatformChanged: () => {
      platformChanged.push(1);
    },
  });

  await waitFor(() => {
    expect(screen.getByTestId("ownership-game-53")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("ownership-search"), {
    target: { value: "Catalog Game 53" },
  });
  expect(screen.getByTestId("ownership-game-53")).toBeDefined();
  expect(screen.queryByTestId("ownership-game-1")).toBeNull();
  fireEvent.change(screen.getByTestId("ownership-search"), { target: { value: "" } });

  fireEvent.click(screen.getByTestId("connect-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Steam");
  });
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-1"));
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-3"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Manual");
    expect(screen.getByTestId("ownership-sources-3").textContent).toContain("Manual");
  });
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-2"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-2").textContent).toContain("Manual");
  });
  fireEvent.click(screen.getByTestId("manual-ownership-toggle-2"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-2").textContent).not.toContain("Manual");
    expect(screen.getByTestId("ownership-sources-2").textContent).toContain("Steam");
  });
  fireEvent.click(screen.getByTestId("unlink-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Manual");
  expect(screen.getByTestId("ownership-sources-1").textContent).not.toContain("Steam");
  expect(screen.getByTestId("ownership-sources-3").textContent).toContain("Manual");
  expect(ownershipChanged.length).toBeGreaterThan(0);
  expect(platformChanged.length).toBeGreaterThan(0);
});

test("empty Group Settings uses the wide card", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada, groups: [] }, clock);
  await renderSettings({ clock, clipboard: createFakeClipboard(), groupId: null });

  expect(screen.getByTestId("group-settings-empty").className).toContain("wide");
  expect(screen.getByTestId("profile-settings").className).toContain("wide");
});

test("Group Settings keeps the wide split layout and labeled controls", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  await renderSettings({ clock, clipboard: createFakeClipboard() });

  await waitFor(() => {
    expect(screen.getByTestId("group-settings")).toBeDefined();
  });
  expect(screen.getByTestId("group-settings").className).toContain("wide");
  expect(
    screen.getByTestId("group-settings").querySelector(".group-settings-split"),
  ).not.toBeNull();
  expect(screen.getByTestId("settings-main-identity")).toBeDefined();
  expect(screen.getByTestId("member-list")).toBeDefined();
  expect(screen.getByTestId("rename-group").textContent).toContain("Rename");
  expect(screen.getByTestId("rotate-invite").textContent).toContain("Rotate Invite Link");
  expect(screen.getByTestId("ownership-search").getAttribute("placeholder")).toBe(
    "Filter known Games…",
  );
});

test("a late initial Invite Link GET does not overwrite a rotated URL", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  const delayed = delayFirstRequest(
    (method, path) => method === "GET" && path === "/api/groups/1/invite",
  );
  await renderSettings({ clock, clipboard: createFakeClipboard() });
  await delayed.started;
  await waitFor(() => {
    expect(screen.getByTestId("rotate-invite")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("rotate-invite"));
  await waitFor(() => {
    expect(screen.getByTestId("invite-link").textContent).toContain("/invite/dev-invite-rotated");
  });
  delayed.release();
  await delayed.delivered;
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.getByTestId("invite-link").textContent).toContain("/invite/dev-invite-rotated");
});

test("a late initial Ownership GET does not overwrite Steam Ownership after connect", async () => {
  const clock = createFakeClock();
  seed({ signedIn: ada }, clock);
  const delayed = delayFirstRequest(
    (method, path) => method === "GET" && path === "/api/me/ownership",
  );
  await renderSettings({ clock, clipboard: createFakeClipboard() });
  await delayed.started;
  await waitFor(() => {
    expect(screen.getByTestId("connect-steam")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("connect-steam"));
  await waitFor(() => {
    expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Steam");
  });
  delayed.release();
  await delayed.delivered;
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(screen.getByTestId("ownership-sources-1").textContent).toContain("Steam");
});

test("unmounting Settings drops late Invite Link and Ownership responses", async () => {
  const clock = createFakeClock();
  const errors: Array<string | null> = [];
  seed({ signedIn: drew }, clock);
  const delayedInvite = delayFirstRequest(
    (method, path) => method === "GET" && path === "/api/groups/1/invite",
  );
  const delayedOwnership = delayFirstRequest(
    (method, path) => method === "GET" && path === "/api/me/ownership",
  );
  const platform = await getPlatformStatus();
  const view = render(
    <SettingsWorkspace
      user={drew}
      providers={["google", "discord"]}
      devMode
      activeGroup={listItem(defaultGroup, drew.id)}
      groupDetail={detailFor(defaultGroup, drew.id)}
      platformStatus={platform.data ?? null}
      linkStatus={null}
      linkError={null}
      onGroupUpdated={() => undefined}
      onGroupRemoved={() => undefined}
      onPlatformChanged={() => undefined}
      onOwnershipChanged={() => undefined}
      onError={(message) => {
        errors.push(message);
      }}
      clock={clock}
      clipboard={createFakeClipboard()}
    />,
  );
  await Promise.all([delayedInvite.started, delayedOwnership.started]);
  view.unmount();
  delayedInvite.release();
  delayedOwnership.release();
  await Promise.all([delayedInvite.delivered, delayedOwnership.delivered]);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(errors.filter((message) => message != null)).toEqual([]);
});
