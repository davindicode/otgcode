import { loadWorkspace, saveWorkspace } from "~/lib/workspace.server";
import { requestUser } from "../../../server/auth";
import type { Route } from "./+types/workspace";

export async function loader({ request }: Route.LoaderArgs) {
  const user = requestUser(request.headers.get("cookie"));
  if (!user) return Response.json({ error: "Authentication required" }, { status: 401 });
  return Response.json(loadWorkspace(user.id));
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST" && request.method !== "PUT") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  const user = requestUser(request.headers.get("cookie"));
  if (!user) return Response.json({ error: "Authentication required" }, { status: 401 });
  try {
    return Response.json(saveWorkspace(user.id, await request.json()));
  } catch {
    return Response.json({ error: "Invalid workspace payload" }, { status: 400 });
  }
}
