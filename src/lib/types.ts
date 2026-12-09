export type Platform = "LinkedIn" | "Instagram" | "Facebook" | "YouTube";
export const PLATFORMS: Platform[] = ["LinkedIn", "Instagram", "Facebook", "YouTube"];

export type Format =
  | "Image"
  | "Carousel"
  | "Document"
  | "Video"
  | "Reel"
  | "Poll"
  | "Text"
  | "Short"
  | "Post";

export type Objective = "Awareness" | "Engagement" | "Traffic" | "Lead generation";

/** Where a piece of content sits in the buyer's journey (see lib/funnel.ts for the default mapping). */
export type FunnelStage = "Awareness" | "Consideration" | "Decision";

/**
 * One enquiry from the lead system (Lead Desk). A lead that has a quotation value is "quoted";
 * one that has a sale value is "won". Until Lead Desk is connected the Funnels page uses sample leads.
 */
export interface Lead {
  id: string;
  /** YYYY-MM-DD the enquiry was received */
  date: string;
  company: string;
  /** Steel | Oil and Gas | Wind | Other */
  industry: string;
  /** One of PRODUCT_LINES in lib/funnel.ts */
  productLine: string;
  /** LinkedIn | Instagram | Facebook | YouTube | Website | Email | Event | Referral */
  source: string;
  country: string;
  /** YYYY-MM-DD the quotation went out (absent = no quotation yet) */
  quotedOn?: string;
  /** Quotation value in INR */
  quotationValue?: number;
  /** YYYY-MM-DD the order was won (absent = not won) */
  wonOn?: string;
  /** Order value in INR */
  saleValue?: number;
}

export interface Account {
  id: string;
  platform: Platform;
  name: string;
  /** Public page / channel link */
  url?: string;
}

export interface Post {
  id: string;
  platform: Platform;
  accountId: string;
  url: string;
  /** ISO timestamp (UTC) */
  publishedAt: string;
  caption: string;
  format: Format;
  hashtags: string[];
  // tags (editable by marketing)
  product: string;
  category: string;
  objective: Objective;
  campaignId: string | null;
  paid: boolean;
  spend: number;
  // platform metrics — null means the platform doesn't expose it (shown as N/A)
  impressions: number | null;
  reach: number | null;
  likes: number;
  comments: number;
  shares: number;
  saves: number | null;
  clicks: number | null;
  videoViews: number | null;
  // outcomes
  sessions: number | null;
  enquiries: number | null;
  leads: number | null;
  notes: string;
  /** Funnel stage set by hand; when absent the stage is worked out from format + category (lib/funnel.ts) */
  stage?: FunnelStage;
  /** false when the platform only reports a date (no time of day) */
  timeKnown?: boolean;
  /** true when likes/comments are real (live API) rather than defaulted to 0 */
  engagementKnown?: boolean;
  /** who published it, when the platform export says (LinkedIn) */
  postedBy?: string;
  /** YouTube only */
  watchHours?: number | null;
  subscribersGained?: number | null;
}

export interface FollowerPoint {
  accountId: string;
  /** YYYY-MM-DD */
  date: string;
  followers: number;
}

/**
 * One day of account-level activity: everyone who saw or engaged with the account that day, whatever it was on (older posts and
 * ads included). Not tied to the day a post was published. null = the platform does not report that number.
 */
export interface DailyPoint {
  accountId: string;
  /** YYYY-MM-DD */
  date: string;
  reach: number | null;
  engagements: number | null;
  newFollowers: number | null;
}

export interface Campaign {
  id: string;
  name: string;
  product: string;
}

export interface Target {
  id: string;
  label: string;
  metric: "posts" | "engagements" | "newFollowers" | "leads";
  monthly: number;
}

export interface PlannedPost {
  id: string;
  date: string; // YYYY-MM-DD
  platform: Platform;
  title: string;
}

/**
 * One row of Google Analytics (GA4) traffic: a day × source × medium × campaign ×
 * content × landing page combination. This single shape serves both the overall
 * website numbers (all rows) and traffic from posts (social rows whose `content`
 * is the post's ID, set through the UTM link).
 */
export interface WebRow {
  /** YYYY-MM-DD */
  date: string;
  source: string;
  medium: string;
  /** utm_campaign ("" when not set) */
  campaign: string;
  /** utm_content — the post ID when the link was tagged ("" when not set) */
  content: string;
  landingPage: string;
  sessions: number;
  newUsers: number;
  engagedSessions: number;
  /** Sum of engagement time across the row's sessions, in seconds */
  engagementSeconds: number;
  /** GA4 key events (e.g. enquiry form submissions) */
  keyEvents: number;
}

/** One day of one Meta ad campaign (Marketing API). Reach is per day: never sum it. */
export interface AdRow {
  date: string;
  campaignId: string;
  campaignName: string;
  /** in the ad account's currency (Dataset.adsCurrency) */
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  leads: number;
}

/**
 * A tagged link created before posting. Its `id` is the link's utm_content, so Google Analytics
 * sessions carrying that id can be tied to the post once the post is attached.
 */
export interface UtmLink {
  id: string;
  /** ISO timestamp */
  createdAt: string;
  platform: Platform;
  /** The website page the link points to (without tags) */
  pageUrl: string;
  /** utm_campaign slug ("" when none) */
  campaign: string;
  /** Short note of what the post is, e.g. "Diwali greeting" */
  label: string;
  /** The full link to paste into the post */
  taggedUrl: string;
  /** The published post's own URL, once known */
  postUrl?: string;
  /** The dashboard post this link belongs to, once attached */
  postId?: string;
}

/** One bar in an audience breakdown (e.g. followers by country). */
export interface AudienceRow {
  accountId: string;
  /** e.g. "Location", "Job function", "Age & gender", "Top countries" */
  dimension: string;
  label: string;
  value: number;
  /** second series, e.g. women in an age & gender row */
  secondary?: number;
  unit: "count" | "percent";
}

export interface Dataset {
  accounts: Account[];
  posts: Post[];
  followers: FollowerPoint[];
  /** Daily account-level numbers, up to today (live accounts only) */
  daily?: DailyPoint[];
  /** true when this copy is older than 10 minutes and the server is refreshing it in the background */
  stale?: boolean;
  campaigns: Campaign[];
  targets: Target[];
  web: WebRow[];
  audience: AudienceRow[];
  /** Daily Meta ad performance per campaign (live from the Marketing API; absent when not connected) */
  ads?: AdRow[];
  adsCurrency?: string;
  /** Tagged links the team created before posting (see the UTM links page) */
  utmLinks?: UtmLink[];
  /** Leads, quotations and sales from Lead Desk (absent until connected: the Funnels page then shows sample leads) */
  leads?: Lead[];
  /** First/last day each account's reports cover (absent for sample data) */
  coverage?: Record<string, { from: string; to: string }>;
  /** Status of live API connections, by source */
  live?: Record<string, { syncedAt?: string; error?: string; note?: string; items?: number; warnings?: string[] }>;
  /** Last time the dataset was refreshed from its source */
  updatedAt: string;
  source: "sample" | "exports" | "database" | "live";
}

export type PostEdit = Partial<
  Pick<
    Post,
    | "product"
    | "category"
    | "objective"
    | "campaignId"
    | "enquiries"
    | "leads"
    | "notes"
    | "sessions"
    | "stage"
  >
>;
