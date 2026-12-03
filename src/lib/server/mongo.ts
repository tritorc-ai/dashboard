import { MongoClient, type Db } from "mongodb";

/**
 * Shared database (MongoDB Atlas). Optional: when MONGODB_URI is not set the dashboard keeps using
 * data/ files and the browser's localStorage, exactly as before.
 * Uses its own database (MONGODB_DB, default "tritorc_social"), separate from the SEO dashboard's.
 */
/** DISABLE_MONGO=1 turns the shared database off (for trying changes locally without touching the live data). */
export const mongoConfigured = () => Boolean(process.env.MONGODB_URI) && process.env.DISABLE_MONGO !== "1";

const g = globalThis as unknown as { __tritorcMongo?: Promise<MongoClient> };

export async function getDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  g.__tritorcMongo ??= new MongoClient(uri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 5 })
    .connect()
    .catch((e) => {
      g.__tritorcMongo = undefined; // allow a retry on the next request
      throw new Error("Could not connect to MongoDB: " + String(e?.message ?? e).replace(uri, "[URI]"));
    });
  return (await g.__tritorcMongo).db(process.env.MONGODB_DB || "tritorc_social");
}

/** Small key/value documents (UTM link list, UI overlay, imported GA4 rows) in the app_state collection. */
export async function readState<T>(key: string): Promise<T | null> {
  const doc = await (await getDb()).collection<{ _id: string; value: T }>("app_state").findOne({ _id: key });
  return doc ? doc.value : null;
}

export async function writeState<T>(key: string, value: T): Promise<void> {
  await (await getDb())
    .collection<{ _id: string; value: T; updatedAt: Date }>("app_state")
    .updateOne({ _id: key }, { $set: { value, updatedAt: new Date() } }, { upsert: true });
}
