export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warmDataset } = await import("./lib/server/dataset-cache");
    warmDataset();
    const { startReminderScheduler } = await import("./lib/server/reminders");
    startReminderScheduler();
    const { warmBrevo } = await import("./lib/server/brevo-api");
    warmBrevo();
    const { startAutomations } = await import("./lib/server/automations");
    startAutomations();
  }
}
