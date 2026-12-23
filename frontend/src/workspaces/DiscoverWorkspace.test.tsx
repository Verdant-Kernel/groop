import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import type { GroupListItem } from "../api/gen/types.gen";
import {
  ada,
  installTestApiAdapter,
  type InstalledTestApiAdapter,
  type TestApiSeedOptions,
} from "../test/api-adapter";
import { DiscoverWorkspace } from "./DiscoverWorkspace";

let adapter: InstalledTestApiAdapter | undefined;

afterEach(() => {
  cleanup();
  adapter?.restore();
  adapter = undefined;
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
  return adapter;
}

function Host({
  activeGroup,
  hidden = false,
}: {
  activeGroup: GroupListItem | null;
  hidden?: boolean;
}) {
  const [needsCount, setNeedsCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <p data-testid="needs-info-count">{needsCount === null ? "" : String(needsCount)}</p>
      {error ? (
        <p role="alert" data-testid="workspace-error">
          {error}
        </p>
      ) : null}
      <DiscoverWorkspace
        key={activeGroup?.id ?? "no-group"}
        activeGroup={activeGroup}
        hidden={hidden}
        onNeedsInfoCountChange={setNeedsCount}
        onError={setError}
      />
    </>
  );
}

test("Discover searches IGDB and annotates Group pool rows", async () => {
  install();
  render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  expect(screen.getByTestId("discover-empty").textContent).toContain("Search IGDB");

  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "helldivers" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-119133").textContent).toContain("HELLDIVERS 2");
  });
  expect(screen.getByTestId("discover-in-group-119133").textContent).toContain("In Group");
  expect(screen.getByTestId("discover-owned-119133").textContent).toContain("Owned by 2");

  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "among" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-1942").textContent).toContain("Among Us");
  });
  expect(screen.queryByTestId("discover-in-group-1942")).toBeNull();
  expect(screen.getByTestId("discover-owned-1942").textContent).toContain("Owned by 0");
});

test("Discover Mode, player count, genre, and Release Stage filters limit hits", async () => {
  install();
  render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("discover-mode-coop"));
  fireEvent.change(screen.getByTestId("discover-player-count"), { target: { value: "4" } });
  fireEvent.change(screen.getByTestId("discover-genre"), { target: { value: "Shooter" } });
  fireEvent.click(screen.getByTestId("discover-stage-released"));
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-119133")).toBeDefined();
  });
  expect(screen.queryByTestId("discover-row-1942")).toBeNull();
  expect(screen.queryByTestId("discover-row-136625")).toBeNull();
});

test("Track Watching and Track Backlog update the Discover hit", async () => {
  install();
  render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "among" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-1942")).toBeDefined();
  });
  expect(screen.queryByTestId("discover-in-group-1942")).toBeNull();

  fireEvent.click(screen.getByTestId("discover-track-watching-1942"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-in-group-1942").textContent).toContain("Watching");
  });
  fireEvent.click(screen.getByTestId("discover-track-backlog-1942"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-in-group-1942").textContent).toContain("Backlog");
  });
});

test("remounting DiscoverWorkspace by Group id clears hits and annotations", async () => {
  install({ groups: twoGroups });
  const { rerender } = render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "helldivers" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-in-group-119133")).toBeDefined();
  });

  rerender(<Host activeGroup={groupTwo} />);
  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  expect(screen.queryByTestId("discover-row-119133")).toBeNull();
  expect(screen.queryByTestId("discover-in-group-119133")).toBeNull();
  expect(screen.getByTestId("discover-empty")).toBeDefined();
  expect((screen.getByTestId("discover-q") as HTMLInputElement).value).toBe("");
});

test("late Discover Track after a Group switch does not change the new Group Needs Info count or error", async () => {
  const installed = install({ groups: twoGroups });
  const { rerender } = render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "among" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-1942")).toBeDefined();
  });
  fireEvent.click(screen.getByTestId("discover-track-watching-1942"));
  await waitFor(() => {
    expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  });

  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "valheim" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-136625")).toBeDefined();
  });

  const trackCountBefore = installed.requests.filter(
    (request) => request.method === "POST" && request.path === "/api/groups/1/discover/track",
  ).length;
  const releaseTrack = installed.hold(
    (request) => request.method === "POST" && request.path === "/api/groups/1/discover/track",
  );
  fireEvent.click(screen.getByTestId("discover-track-watching-136625"));
  await waitFor(() => {
    expect(
      installed.requests.filter(
        (request) => request.method === "POST" && request.path === "/api/groups/1/discover/track",
      ).length,
    ).toBe(trackCountBefore + 1);
  });

  rerender(<Host activeGroup={groupTwo} />);
  await waitFor(() => {
    expect(screen.getByTestId("discover-empty")).toBeDefined();
  });
  expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  expect(screen.queryByTestId("workspace-error")).toBeNull();

  releaseTrack();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  expect(screen.getByTestId("needs-info-count").textContent).toBe("1");
  expect(screen.queryByTestId("workspace-error")).toBeNull();
});

test("hiding Discover and showing it again keeps the last search", async () => {
  install();
  const { rerender } = render(<Host activeGroup={groupOne} />);

  await waitFor(() => {
    expect(screen.getByTestId("view-discover")).toBeDefined();
  });
  fireEvent.change(screen.getByTestId("discover-q"), { target: { value: "helldivers" } });
  fireEvent.click(screen.getByTestId("discover-search"));
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-119133")).toBeDefined();
  });

  rerender(<Host activeGroup={groupOne} hidden />);
  expect(screen.queryByTestId("view-discover")).toBeNull();

  rerender(<Host activeGroup={groupOne} />);
  await waitFor(() => {
    expect(screen.getByTestId("discover-row-119133").textContent).toContain("HELLDIVERS 2");
  });
  expect((screen.getByTestId("discover-q") as HTMLInputElement).value).toBe("helldivers");
  expect(screen.getByTestId("discover-in-group-119133")).toBeDefined();
});
