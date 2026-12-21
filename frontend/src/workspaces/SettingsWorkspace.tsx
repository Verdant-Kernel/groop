import { useEffect, useRef, useState } from "react";
import { Check, Copy, Pencil, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { errorDetail } from "../api/client";
import {
  addManualOwnership,
  deleteGroup,
  devConnectSteam,
  getGroupInvite,
  leaveGroup,
  listGroupPlayLogs,
  listUserOwnership,
  removeGroupMember,
  removeManualOwnership,
  rotateGroupInvite,
  syncSteam,
  unlinkPlatformAccount,
  updateGroup,
  updateGroupMember,
} from "../api/gen/sdk.gen";
import type {
  GroupDetailBody,
  GroupListItem,
  PlayLogBody,
  PlatformAccountBody,
  PlatformStatusBody,
  UserBody,
  UserGameOwnershipItem,
} from "../api/gen/types.gen";
import { LabeledIcon, LOGIN_PROVIDERS, providerLabel, SearchField, formatTimestamp } from "../ui";

export interface SettingsClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof globalThis.setTimeout> | number;
  clearTimeout(id: ReturnType<typeof globalThis.setTimeout> | number): void;
}

export interface SettingsClipboard {
  writeText(text: string): Promise<void>;
}

export interface SettingsWorkspaceProps {
  user: UserBody;
  providers: string[];
  devMode: boolean;
  activeGroup: GroupListItem | null;
  groupDetail: GroupDetailBody | null;
  platformStatus: PlatformStatusBody | null;
  linkStatus: string | null;
  linkError: string | null;
  onGroupUpdated: () => Promise<void> | void;
  onGroupRemoved: () => Promise<void> | void;
  onPlatformChanged: () => Promise<void> | void;
  onOwnershipChanged: () => Promise<void> | void;
  onError: (message: string | null) => void;
  clock?: SettingsClock;
  clipboard?: SettingsClipboard;
}

export const defaultSettingsClock: SettingsClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (id) => {
    window.clearTimeout(id as number);
  },
};

export const defaultSettingsClipboard: SettingsClipboard = {
  async writeText(text) {
    const write = navigator.clipboard?.writeText;
    if (typeof write !== "function") {
      throw new Error("clipboard unavailable");
    }
    await write.call(navigator.clipboard, text);
  },
};

function formatSteamStatus(acct: PlatformAccountBody): string {
  if (acct.privacyWarning) {
    return "Private library";
  }
  if (acct.lastSyncStatus === "error") {
    return "Sync error";
  }
  return `Synced · ${acct.syncedGameCount} ${acct.syncedGameCount === 1 ? "Game" : "Games"}`;
}

export function SettingsWorkspace({
  user,
  providers,
  devMode,
  activeGroup,
  groupDetail,
  platformStatus,
  linkStatus,
  linkError,
  onGroupUpdated,
  onGroupRemoved,
  onPlatformChanged,
  onOwnershipChanged,
  onError,
  clock = defaultSettingsClock,
  clipboard = defaultSettingsClipboard,
}: SettingsWorkspaceProps) {
  const [renameValue, setRenameValue] = useState(groupDetail?.name ?? "");
  const [renameStatus, setRenameStatus] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteCopyStatus, setInviteCopyStatus] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [deleteConfirming, setDeleteConfirming] = useState(false);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const [ownershipGames, setOwnershipGames] = useState<UserGameOwnershipItem[]>([]);
  const [ownershipSearch, setOwnershipSearch] = useState("");
  const [playLogs, setPlayLogs] = useState<PlayLogBody[]>([]);
  const [steamBusy, setSteamBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => clock.now());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const mountedRef = useRef(false);
  const inviteGenRef = useRef(0);
  const ownershipGenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inviteGenRef.current += 1;
      ownershipGenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (groupDetail?.name != null) {
      setRenameValue(groupDetail.name);
    }
  }, [groupDetail?.name]);

  useEffect(() => {
    const gen = ++ownershipGenRef.current;
    void (async () => {
      const result = await listUserOwnership();
      if (!mountedRef.current || gen !== ownershipGenRef.current) {
        return;
      }
      if (result.data) {
        setOwnershipGames(result.data);
      }
    })();
  }, []);

  const loadInvite = async (nextGroupId: number) => {
    const gen = ++inviteGenRef.current;
    const invite = await getGroupInvite({ path: { id: nextGroupId } });
    if (!mountedRef.current || gen !== inviteGenRef.current) {
      return;
    }
    if (invite.data) {
      setInviteLink(`${window.location.origin}${invite.data.url}`);
      return;
    }
    setInviteLink(null);
    if (invite.response?.status !== 403) {
      onErrorRef.current(errorDetail(invite.error, "Could not load Invite Link"));
    }
  };

  const groupId = activeGroup?.id ?? null;
  const membersCanInvite = groupDetail?.membersCanInvite;

  useEffect(() => {
    if (groupId == null) {
      inviteGenRef.current += 1;
      setInviteLink(null);
      setPlayLogs([]);
      return;
    }
    void loadInvite(groupId);
    void (async () => {
      const result = await listGroupPlayLogs({ path: { id: groupId } });
      if (!mountedRef.current) {
        return;
      }
      if (result.data) {
        setPlayLogs(result.data);
        return;
      }
      setPlayLogs([]);
      if (result.error) {
        onErrorRef.current(errorDetail(result.error, "Could not load Play Log"));
      }
    })();
  }, [groupId, membersCanInvite]);

  useEffect(() => {
    if (!deleteConfirming) {
      return;
    }
    cancelDeleteRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setDeleteConfirming(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleteConfirming]);

  useEffect(() => {
    if (!inviteCopied) {
      return;
    }
    const id = clock.setTimeout(() => setInviteCopied(false), 1500);
    return () => clock.clearTimeout(id);
  }, [inviteCopied, clock]);

  const steamNextSyncAt =
    (platformStatus?.accounts ?? []).find((acct) => acct.provider === "steam")?.nextSyncAt ?? null;

  useEffect(() => {
    if (!steamNextSyncAt) {
      return;
    }
    const wait = new Date(steamNextSyncAt).getTime() - clock.now();
    if (wait <= 0) {
      setNowMs(clock.now());
      return;
    }
    const id = clock.setTimeout(() => setNowMs(clock.now()), wait + 25);
    return () => clock.clearTimeout(id);
  }, [steamNextSyncAt, clock]);

  async function refreshOwnership() {
    const gen = ++ownershipGenRef.current;
    const updated = await listUserOwnership();
    if (!mountedRef.current || gen !== ownershipGenRef.current) {
      return;
    }
    if (updated.data) {
      setOwnershipGames(updated.data);
    }
  }

  async function saveGroupName() {
    if (!activeGroup || !groupDetail) {
      return;
    }
    if (renameValue === groupDetail.name) {
      setRenameStatus(null);
      return;
    }
    onError(null);
    setRenameStatus(null);
    setInviteCopyStatus(null);
    const result = await updateGroup({ path: { id: activeGroup.id }, body: { name: renameValue } });
    if (!result.data) {
      onError(errorDetail(result.error, "Could not rename Group"));
      return;
    }
    setRenameStatus("Group renamed");
    await onGroupUpdated();
  }

  async function toggleMembersCanInvite() {
    if (!activeGroup || !groupDetail) {
      return;
    }
    onError(null);
    const result = await updateGroup({
      path: { id: activeGroup.id },
      body: { membersCanInvite: !groupDetail.membersCanInvite },
    });
    if (!result.data) {
      onError(errorDetail(result.error, "Could not update invite settings"));
      return;
    }
    inviteGenRef.current += 1;
    await loadInvite(activeGroup.id);
    await onGroupUpdated();
  }

  async function copyInviteLink() {
    if (!inviteLink) {
      return;
    }
    setInviteCopyStatus(null);
    setRenameStatus(null);
    setInviteCopied(false);
    try {
      await clipboard.writeText(inviteLink);
      setInviteCopyStatus("Invite Link copied");
      setInviteCopied(true);
    } catch {
      setInviteCopied(false);
      setInviteCopyStatus("Could not copy Invite Link. Copy it manually from the link above.");
    }
  }

  async function rotateInvite() {
    if (!activeGroup) {
      return;
    }
    onError(null);
    setInviteCopyStatus(null);
    setRenameStatus(null);
    setInviteCopied(false);
    const result = await rotateGroupInvite({ path: { id: activeGroup.id } });
    if (!result.data) {
      onError(errorDetail(result.error, "Could not rotate Invite Link"));
      return;
    }
    inviteGenRef.current += 1;
    setInviteLink(`${window.location.origin}${result.data.url}`);
  }

  async function setMemberRole(memberId: number, role: "owner" | "member") {
    if (!activeGroup) {
      return;
    }
    onError(null);
    const result = await updateGroupMember({
      path: { id: activeGroup.id, userId: memberId },
      body: { role },
    });
    if (result.error) {
      onError(errorDetail(result.error, "Could not update Member role"));
      return;
    }
    await onGroupUpdated();
  }

  async function removeMember(memberId: number) {
    if (!activeGroup) {
      return;
    }
    onError(null);
    const result = await removeGroupMember({ path: { id: activeGroup.id, userId: memberId } });
    if (result.error) {
      onError(errorDetail(result.error, "Could not remove Member"));
      return;
    }
    await onGroupUpdated();
  }

  async function leaveActiveGroup() {
    if (!activeGroup) {
      return;
    }
    onError(null);
    const result = await leaveGroup({ path: { id: activeGroup.id } });
    if (result.error) {
      onError(errorDetail(result.error, "Could not leave Group"));
      return;
    }
    await onGroupRemoved();
  }

  async function deleteActiveGroup() {
    if (!activeGroup) {
      return;
    }
    onError(null);
    const result = await deleteGroup({ path: { id: activeGroup.id } });
    if (result.error) {
      onError(errorDetail(result.error, "Could not delete Group"));
      return;
    }
    setDeleteConfirming(false);
    await onGroupRemoved();
  }

  async function handleConnectSteamDev() {
    onError(null);
    setSteamBusy(true);
    try {
      const result = await devConnectSteam();
      if (!result.data) {
        onError(errorDetail(result.error, "Could not connect Steam"));
        return;
      }
      ownershipGenRef.current += 1;
      await refreshOwnership();
      await onPlatformChanged();
    } finally {
      setSteamBusy(false);
    }
  }

  async function handleSyncSteam() {
    onError(null);
    setSteamBusy(true);
    try {
      const result = await syncSteam();
      if (!result.data) {
        onError(errorDetail(result.error, "Could not sync Steam library"));
        return;
      }
      ownershipGenRef.current += 1;
      await refreshOwnership();
      await onPlatformChanged();
    } finally {
      setSteamBusy(false);
    }
  }

  async function handleUnlinkSteam() {
    onError(null);
    setSteamBusy(true);
    try {
      const result = await unlinkPlatformAccount({ path: { provider: "steam" } });
      if (result.error) {
        onError(errorDetail(result.error, "Could not unlink Steam"));
        return;
      }
      ownershipGenRef.current += 1;
      await refreshOwnership();
      await onPlatformChanged();
    } finally {
      setSteamBusy(false);
    }
  }

  async function handleToggleManualOwnership(gameId: number, currentlyManual: boolean) {
    onError(null);
    if (currentlyManual) {
      const result = await removeManualOwnership({ path: { gameId } });
      if (result.error) {
        onError(errorDetail(result.error, "Could not remove manual Ownership"));
        return;
      }
    } else {
      const result = await addManualOwnership({ path: { gameId } });
      if (result.error) {
        onError(errorDetail(result.error, "Could not add manual Ownership"));
        return;
      }
    }
    ownershipGenRef.current += 1;
    await refreshOwnership();
    await onOwnershipChanged();
  }

  const isOwner = groupDetail?.role === "owner";
  const members = groupDetail?.members ?? [];
  const ownerCount = members.filter((member) => member.role === "owner").length;
  const steamAccount =
    (platformStatus?.accounts ?? []).find((acct) => acct.provider === "steam") ?? null;
  const steamCooldownActive = Boolean(
    steamAccount?.nextSyncAt && new Date(steamAccount.nextSyncAt).getTime() > nowMs,
  );
  const query = ownershipSearch.trim().toLowerCase();
  const visibleOwnership = query
    ? ownershipGames.filter((game) => game.name.toLowerCase().includes(query))
    : ownershipGames;
  const linkedProviders = user.providers ?? [];
  const unlinkedProviders = LOGIN_PROVIDERS.filter(
    (provider) => providers.includes(provider) && !linkedProviders.includes(provider),
  );

  return (
    <>
      {activeGroup && groupDetail ? (
        <section className="card wide" data-testid="group-settings">
          <h1>Group Settings</h1>
          <div className="group-settings-split">
            <div className="settings-main" data-testid="settings-main-identity">
              {isOwner ? (
                <div className="settings-row">
                  <input
                    data-testid="group-name"
                    value={renameValue}
                    onChange={(event) => setRenameValue(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    data-testid="rename-group"
                    onClick={() => void saveGroupName()}
                  >
                    <LabeledIcon icon={Pencil}>Rename</LabeledIcon>
                  </button>
                  {renameStatus ? (
                    <p
                      role="status"
                      aria-live="polite"
                      className="lede"
                      data-testid="rename-status"
                    >
                      {renameStatus}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p data-testid="group-name-readonly">{groupDetail.name}</p>
              )}
              {inviteLink ? (
                <div className="settings-row">
                  <p>
                    Invite Link:{" "}
                    <a
                      className="invite-link"
                      href={inviteLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="invite-link"
                    >
                      {inviteLink}
                    </a>
                  </p>
                  <button
                    type="button"
                    className="btn"
                    data-testid="copy-invite-link"
                    onClick={() => void copyInviteLink()}
                  >
                    {inviteCopied ? (
                      <LabeledIcon icon={Check}>Copied</LabeledIcon>
                    ) : (
                      <LabeledIcon icon={Copy}>Copy Invite Link</LabeledIcon>
                    )}
                  </button>
                  {inviteCopyStatus ? (
                    <p
                      role={inviteCopyStatus.startsWith("Could not") ? "alert" : "status"}
                      aria-live="polite"
                      className={inviteCopyStatus.startsWith("Could not") ? "error" : "lede"}
                      data-testid="invite-link-status"
                    >
                      {inviteCopyStatus}
                    </p>
                  ) : null}
                </div>
              ) : isOwner || groupDetail.membersCanInvite ? (
                <p>Could not load Invite Link.</p>
              ) : (
                <p>Invite Link is limited to Owners.</p>
              )}
              {isOwner ? (
                <div className="settings-row">
                  <button
                    type="button"
                    className="btn"
                    data-testid="rotate-invite"
                    onClick={() => void rotateInvite()}
                  >
                    <LabeledIcon icon={RefreshCw}>Rotate Invite Link</LabeledIcon>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    role="switch"
                    aria-checked={groupDetail.membersCanInvite}
                    data-testid="members-can-invite"
                    onClick={() => void toggleMembersCanInvite()}
                  >
                    Members can invite: {groupDetail.membersCanInvite ? "on" : "off"}
                  </button>
                </div>
              ) : null}
            </div>
            <div className="settings-side">
              {isOwner ? (
                <>
                  <ul className="member-list" data-testid="member-list">
                    {members.map((member) => (
                      <li key={member.id} data-testid={`member-${member.id}`}>
                        <span>{member.displayName}</span>
                        <span data-testid={`member-role-${member.id}`}>
                          {member.role === "owner" ? "Owner" : "Member"}
                        </span>
                        {member.role === "member" ? (
                          <button
                            type="button"
                            className="btn"
                            data-testid={`promote-member-${member.id}`}
                            onClick={() => void setMemberRole(member.id, "owner")}
                          >
                            <LabeledIcon icon={UserPlus}>Promote to Owner</LabeledIcon>
                          </button>
                        ) : member.id !== user.id || ownerCount > 1 ? (
                          <button
                            type="button"
                            className="btn"
                            data-testid={`demote-member-${member.id}`}
                            onClick={() => void setMemberRole(member.id, "member")}
                          >
                            Demote to Member
                          </button>
                        ) : null}
                        {member.id !== user.id ? (
                          <button
                            type="button"
                            className="btn"
                            data-testid={`remove-member-${member.id}`}
                            onClick={() => void removeMember(member.id)}
                          >
                            Remove
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {deleteConfirming ? (
                    <div className="settings-row" data-testid="delete-group-confirm">
                      <p>Delete this Group? This cannot be undone.</p>
                      <button
                        ref={cancelDeleteRef}
                        type="button"
                        className="btn"
                        data-testid="cancel-delete-group"
                        onClick={() => setDeleteConfirming(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        data-testid="confirm-delete-group"
                        onClick={() => void deleteActiveGroup()}
                      >
                        <LabeledIcon icon={Trash2}>Delete Group</LabeledIcon>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn danger"
                      data-testid="delete-group"
                      onClick={() => setDeleteConfirming(true)}
                    >
                      <LabeledIcon icon={Trash2}>Delete Group</LabeledIcon>
                    </button>
                  )}
                </>
              ) : (
                <ul className="member-list" data-testid="member-list">
                  {members.map((member) => (
                    <li key={member.id} data-testid={`member-${member.id}`}>
                      <span>{member.displayName}</span>
                      <span data-testid={`member-role-${member.id}`}>
                        {member.role === "owner" ? "Owner" : "Member"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="play-log" data-testid="play-log">
                <h2>Play Log</h2>
                {playLogs.length === 0 ? (
                  <p className="lede">No confirmed picks yet.</p>
                ) : (
                  <ul className="member-list">
                    {playLogs.map((entry) => (
                      <li key={entry.id} data-testid={`play-log-${entry.id}`}>
                        <span>{entry.gameName}</span>
                        <span>{formatTimestamp(entry.playedAt)}</span>
                        <span>
                          {(entry.memberNames && entry.memberNames.length > 0
                            ? entry.memberNames
                            : (entry.memberIds ?? []).map(
                                (memberId) =>
                                  members.find((member) => member.id === memberId)?.displayName ??
                                  "Member",
                              )
                          ).join(", ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <button
                type="button"
                className="btn"
                data-testid="leave-group"
                onClick={() => {
                  setDeleteConfirming(false);
                  void leaveActiveGroup();
                }}
              >
                Leave Group
              </button>
            </div>
          </div>
        </section>
      ) : (
        <section className="card wide" data-testid="group-settings-empty">
          <h1>Group Settings</h1>
          <p>Create or join a Group to manage Members and Invite Links.</p>
        </section>
      )}
      <section className="card wide" data-testid="profile-settings">
        <h1>Profile Settings</h1>
        {linkError ? (
          <p role="alert" className="error" data-testid="profile-link-error">
            {linkError}
          </p>
        ) : null}
        {linkStatus ? (
          <p role="status" aria-live="polite" data-testid="profile-link-status">
            {linkStatus}
          </p>
        ) : null}
        <p>
          Email: <span data-testid="profile-email">{user.email}</span>
        </p>
        <div className="settings-row">
          <span>Linked login providers:</span>
          <span className="provider-chips" data-testid="profile-providers">
            {linkedProviders.map((provider) => (
              <span key={provider} className="chip" data-testid={`linked-provider-${provider}`}>
                {provider}
              </span>
            ))}
          </span>
        </div>
        {unlinkedProviders.length > 0 ? (
          <div className="settings-row" data-testid="profile-link-actions">
            {unlinkedProviders.map((provider) => (
              <a
                key={provider}
                className="btn"
                href={`/api/auth/${provider}/link`}
                data-testid={`link-provider-${provider}`}
              >
                Link {providerLabel(provider)}
              </a>
            ))}
          </div>
        ) : null}

        <div className="profile-section" data-testid="steam-account-section">
          <h2>Steam Platform Account</h2>
          {!steamAccount ? (
            <>
              <p>
                Status: <span data-testid="steam-sync-status">Not connected</span>
              </p>
              {devMode ? (
                <button
                  type="button"
                  className="btn primary"
                  data-testid="connect-steam"
                  disabled={steamBusy}
                  onClick={() => void handleConnectSteamDev()}
                >
                  Connect Steam
                </button>
              ) : platformStatus?.steamConfigured ? (
                <a
                  className="btn primary"
                  href="/api/platform/steam/start"
                  data-testid="connect-steam"
                >
                  Connect Steam
                </a>
              ) : (
                <p className="lede" data-testid="steam-unconfigured">
                  Steam integration is not configured on this server.
                </p>
              )}
            </>
          ) : (
            <>
              <p>
                SteamID64: <span data-testid="steam-external-id">{steamAccount.externalId}</span>
              </p>
              <p>
                Status:{" "}
                <span data-testid="steam-sync-status">{formatSteamStatus(steamAccount)}</span>
              </p>
              <p>
                Last synced:{" "}
                <span data-testid="steam-last-synced">
                  {formatTimestamp(steamAccount.lastSyncedAt)}
                </span>
              </p>
              {steamAccount.privacyWarning ? (
                <div role="status" className="privacy-warning" data-testid="steam-privacy-warning">
                  <strong>Your Steam library is private.</strong> Open Steam → Edit Profile →
                  Privacy Settings, set <strong>My profile</strong> and{" "}
                  <strong>Game details</strong> to <strong>Public</strong>. Then use{" "}
                  <strong>Sync now</strong> when the cooldown ends, or mark owned Games manually
                  below.
                </div>
              ) : null}
              <div className="settings-row">
                <button
                  type="button"
                  className="btn"
                  data-testid="sync-steam"
                  disabled={steamBusy || steamCooldownActive}
                  onClick={() => void handleSyncSteam()}
                >
                  <LabeledIcon icon={RefreshCw} spin={steamBusy}>
                    Sync now
                  </LabeledIcon>
                </button>
                <button
                  type="button"
                  className="btn"
                  data-testid="unlink-steam"
                  disabled={steamBusy}
                  onClick={() => void handleUnlinkSteam()}
                >
                  Unlink Steam
                </button>
              </div>
              {steamCooldownActive && steamAccount.nextSyncAt ? (
                <p className="lede" data-testid="steam-cooldown">
                  Sync cooldown active until {formatTimestamp(steamAccount.nextSyncAt)}.
                </p>
              ) : null}
            </>
          )}
        </div>

        <div className="profile-section" data-testid="manual-ownership-section">
          <h2>Game Ownership</h2>
          <p className="lede">
            Mark non-Steam copies (Game Pass, Epic Games, GOG) or override while keeping Steam
            private. Unlinking Steam preserves manual Ownership.
          </p>
          <div className="settings-row">
            <SearchField
              testId="ownership-search"
              value={ownershipSearch}
              placeholder="Filter known Games…"
              onChange={setOwnershipSearch}
            />
          </div>
          {ownershipGames.length === 0 ? (
            <p className="lede" data-testid="ownership-empty">
              No Games known yet. Connect Steam to import your library.
            </p>
          ) : (
            <ul className="ownership-list" data-testid="ownership-game-list">
              {visibleOwnership.map((game) => {
                const sources = game.sources ?? [];
                const hasSteam = sources.includes("steam");
                const hasManual = sources.includes("manual");
                return (
                  <li key={game.gameId} data-testid={`ownership-game-${game.gameId}`}>
                    <span className="game-title">{game.name}</span>
                    <span className="badge-row" data-testid={`ownership-sources-${game.gameId}`}>
                      {hasSteam ? <span className="badge steam">Steam</span> : null}
                      {hasManual ? <span className="badge manual">Manual</span> : null}
                    </span>
                    <button
                      type="button"
                      className="btn"
                      aria-pressed={hasManual}
                      data-testid={`manual-ownership-toggle-${game.gameId}`}
                      onClick={() => void handleToggleManualOwnership(game.gameId, hasManual)}
                    >
                      {hasManual ? "Remove manual" : "Mark owned"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
