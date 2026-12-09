/**
 * Behind the TRITORC sign-in, nginx adds the signed-in user's role in the x-tritorc-role header (clients cannot set it:
 * nginx overwrites it). Viewers are read-only. Without the header (local development) everything is allowed.
 */
export function denyViewer(request: Request): Response | null {
  if (request.headers.get("x-tritorc-role") === "viewer") {
    return Response.json({ error: "Your account is view-only. Ask an administrator for editor access." }, { status: 403 });
  }
  return null;
}

/** Administrators only (adding a social medium). Without the header (local development) everything is allowed. */
export function requireAdmin(request: Request): Response | null {
  const role = request.headers.get("x-tritorc-role");
  if (role && role !== "admin") {
    return Response.json({ error: "Only an administrator can do this." }, { status: 403 });
  }
  return null;
}
