/** Runs once when the server starts. Keeps the Brevo copy loaded and fresh so the page opens instantly. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { warmBrevo } = await import("./lib/server/brevo-api");
  warmBrevo();
}
