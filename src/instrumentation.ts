export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warmDataset } = await import("./lib/server/dataset-cache");
    warmDataset();
  }
}
