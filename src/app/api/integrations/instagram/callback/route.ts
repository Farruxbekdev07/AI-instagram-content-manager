import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { OAUTH_COOKIE, OAUTH_COOKIE_PATH } from "@/features/publishing/oauth-cookie";
import { logger } from "@/server/logger";
import { saveInstagramAccount, workspaceOwnerIds } from "@/server/publishing/connection";
import { exchangeCode, InstagramError } from "@/server/publishing/instagram";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

const digest = (value: string) => createHash("sha256").update(value).digest();
const UUID = /^[0-9a-f-]{36}$/;

/** Instagram sends the browser back here with a one-time code. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const jar = await cookies();
  const [state = "", workspaceId = "", assetId = ""] = (jar.get(OAUTH_COOKIE)?.value ?? "").split(".");
  jar.set(OAUTH_COOKIE, "", { path: OAUTH_COOKIE_PATH, maxAge: 0 });
  // Relative on purpose: behind a proxy the server does not know its public address.
  const back = (notice: string) => new Response(null, { status: 303, headers: { Location: `${UUID.test(assetId) ? `/videos/${assetId}/publish` : "/settings"}?instagram=${notice}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

  const context = await resolveApiWorkspaceContext();
  if (!context) return new Response(null, { status: 303, headers: { Location: "/sign-in" } });
  const { workspace, user } = context;
  // Without this check a stranger could make someone connect the stranger's account.
  if (!state || workspaceId !== workspace.id || !timingSafeEqual(digest(state), digest(query.get("state") ?? ""))) {
    logger.warn("instagram_state_mismatch", { workspaceId: workspace.id });
    return back("failed");
  }
  if (query.has("error")) return back("declined");
  const code = (query.get("code") ?? "").replace(/#_$/, "");
  if (!code || !(await workspaceOwnerIds(workspace.id)).includes(user.id)) return back("failed");
  try {
    await saveInstagramAccount(workspace.id, user.id, await exchangeCode(code));
    return back("connected");
  } catch (error) {
    logger.error("instagram_connect_failed", error, { workspaceId: workspace.id });
    return back(error instanceof InstagramError && error.category === "missing_permission" ? "permission" : "failed");
  }
}
