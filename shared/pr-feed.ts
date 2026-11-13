import {
  type FeedCodec,
  type HostFeedController,
  type HostFeedDeps,
  createFeedController,
} from "./feed";
import {
  type HostPrs,
  applyUpdate,
  pruneHost,
  updateWorkspaceId,
  upsertPage,
  workspaceKey,
} from "./pr";

// The workspace feed: raw workspace descriptors of each online host, read into the PR and git
// families. The controller is the generic one in shared/feed.

export {
  type FeedObserver,
  type FeedPage,
  type FeedQuery,
  type FeedSubscription,
  type HostFeedController,
  hostGone,
} from "./feed";

export const workspaceCodec: FeedCodec<HostPrs> = {
  noun: "Workspace",
  updateType: "workspace_update",
  upsertPage,
  applyUpdate,
  updateKey(serverId, payload) {
    const id = updateWorkspaceId(payload);
    return id === null ? null : workspaceKey(serverId, id);
  },
  prune: pruneHost,
};

export type WorkspaceFeedDeps = HostFeedDeps<HostPrs>;

export function createHostFeedController(deps: WorkspaceFeedDeps): HostFeedController {
  return createFeedController(deps, workspaceCodec);
}
