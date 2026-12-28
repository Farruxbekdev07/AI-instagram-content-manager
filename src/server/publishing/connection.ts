import "server-only";
import type { ConnectedAccount } from "./types";

/**
 * The workspace's connected Instagram account. Always null: the Meta connection
 * is not built yet (docs/PUBLISHING.md), and nothing here may pretend it is.
 */
export async function getInstagramConnection(workspaceId: string): Promise<ConnectedAccount | null> {
  void workspaceId;
  return null;
}
