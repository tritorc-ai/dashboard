import type { FunnelStage, Lead, Post } from "./types";
import { engagementRate, engagements, groupBy, sum, sumOrNull } from "./metrics";

/* ---------------------------------------------------------------------------------------------
 * Marketing funnel: which stage a post sits in, plus the numbers for each stage.
 * Sales funnel: leads -> quotations -> sales, from the Lead type.
 * --------------------------------------------------------------------------------------------- */

export const STAGES: FunnelStage[] = ["Awareness", "Consideration", "Decision"];

/** What typically qualifies at each stage (from the team's content-funnel reference). Shown next to the funnel. */
export const STAGE_CONTENT: Record<FunnelStage, { goal: string; examples: string[] }> = {
  Awareness: {
    goal: "People discover Tritorc and learn about a problem",
    examples: ["Educational blog post", "Infographics", "Statistics or survey results", "Checklists", "Podcast", "Ebooks"],
  },
  Consideration: {
    goal: "People weigh up how Tritorc solves it",
    examples: ["Comparison guide", "How-to guide", "White paper", "Case studies", "Interactive content", "Downloadable assets", "How-to videos"],
  },
  Decision: {
    goal: "People choose a supplier and ask for a quote",
    examples: ["Competitor alternatives", "Product reviews", "Competitor versus", "Product demo / tutorial", "Free tools", "Interactive product tours", "Pricing & landing pages"],
  },
};

/**
 * Default stage of a post, worked out from its tags. A stage chosen by hand on the post always wins.
 * Edit this one function to change how content is sorted into stages.
 */
export function stageOf(p: Post): FunnelStage {
  if (p.stage) return p.stage;
  if (p.objective === "Lead generation") return "Decision";
  const video = p.format === "Video" || p.format === "Reel" || p.format === "Short";
  switch (p.category) {
    case "Product":
      // product demos, tours and carousels push towards a quote; a plain product picture is still "considering"
      return video || p.format === "Carousel" || p.format === "Document" ? "Decision" : "Consideration";
    case "Case study":
    case "Services":
      return "Consideration";
    case "Educational":
      // guides, white papers and how-to videos are consideration content; short tips and graphics are awareness
      return p.format === "Document" || p.format === "Video" ? "Consideration" : "Awareness";
    default:
      return "Awareness"; // Corporate, Event
  }
}

/* ---------- product lines and industries ---------- */

export const PRODUCT_LINES = [
  "Controlled Bolting",
  "Lifting Tools",
  "Pipeline and Process Services",
  "Tube Tools",
  "Specialised Engg. Services",
];

/** Posts are tagged with the older product list; this maps each tag onto a product line. Adjust to taste. */
const PRODUCT_TO_LINE: Record<string, string> = {
  "Hydraulic Torque Wrenches": "Controlled Bolting",
  "Bolt Tensioners": "Controlled Bolting",
  "Pneumatic Tools": "Controlled Bolting",
  "Hot Tapping": "Pipeline and Process Services",
  "On-site Machining": "Specialised Engg. Services",
  "Tube Expanders": "Tube Tools",
};
export const GENERAL_LINE = "General / brand";
export const productLineOf = (p: Post) => PRODUCT_TO_LINE[p.product] ?? GENERAL_LINE;

export const INDUSTRIES = ["Steel", "Oil and Gas", "Wind", "Other"];

const INDUSTRY_RULES: [string, RegExp][] = [
  ["Wind", /wind|turbine|nacelle/i],
  ["Steel", /steel|rolling mill|furnace/i],
  ["Oil and Gas", /\boil\b|\bgas\b|oilandgas|refiner|petro|pipeline|offshore|o&g|hot ?tapping/i],
];
/** Industry guessed from the caption and hashtags (posts carry no industry tag of their own). */
export function industryOf(p: Post): string {
  const text = `${p.caption} ${p.hashtags.join(" ")}`;
  return INDUSTRY_RULES.find(([, rx]) => rx.test(text))?.[0] ?? "Other";
}

/* ---------- content funnel ---------- */

export interface StageStats {
  stage: FunnelStage;
  posts: number;
  /** Reach, or impressions where a platform has no reach (LinkedIn), added up across posts */
  reach: number;
  engagements: number;
  /** engagements / reach, in % (null when there is no reach) */
  rate: number | null;
  clicks: number | null;
  sessions: number | null;
  leads: number | null;
  /** The content types (formats) in this stage, biggest first */
  formats: { format: string; posts: number; engagements: number; rate: number | null }[];
}

const viewsOf = (p: Post) => p.reach ?? p.impressions ?? 0;
const rateOf = (eng: number, reach: number) => (reach ? (eng / reach) * 100 : null);

export function statsFor(stage: FunnelStage, posts: Post[]): StageStats {
  const reach = sum(posts, viewsOf);
  const eng = sum(posts, engagements);
  const formats = [...groupBy(posts, (p) => p.format)].map(([format, g]) => {
    const e = sum(g, engagements);
    return { format, posts: g.length, engagements: e, rate: rateOf(e, sum(g, viewsOf)) };
  });
  formats.sort((a, b) => b.posts - a.posts);
  return {
    stage,
    posts: posts.length,
    reach,
    engagements: eng,
    rate: rateOf(eng, reach),
    clicks: sumOrNull(posts, (p) => p.clicks),
    sessions: sumOrNull(posts, (p) => p.sessions),
    leads: sumOrNull(posts, (p) => p.leads),
    formats,
  };
}

export function contentFunnel(posts: Post[]): StageStats[] {
  const by = groupBy(posts, (p) => stageOf(p));
  return STAGES.map((s) => statsFor(s, by.get(s) ?? []));
}

/** Average engagement rate of the individual posts (the platform's own definition), for tooltips and tables. */
export const meanRate = (posts: Post[]): number | null => {
  const r = posts.map(engagementRate).filter((x): x is number => x != null);
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
};

/* ---------- sales funnel ---------- */

export interface SalesStats {
  leads: number;
  quotations: number;
  sales: number;
  quotedValue: number;
  salesValue: number;
  /** % of leads that got a quotation */
  leadToQuote: number | null;
  /** % of quotations that became a sale */
  quoteToSale: number | null;
  /** % of leads that became a sale */
  leadToSale: number | null;
}

const pct = (a: number, b: number) => (b ? (a / b) * 100 : null);

export function salesFunnel(leads: Lead[]): SalesStats {
  const quoted = leads.filter((l) => l.quotationValue != null || l.saleValue != null);
  const won = leads.filter((l) => l.saleValue != null);
  return {
    leads: leads.length,
    quotations: quoted.length,
    sales: won.length,
    quotedValue: sum(quoted, (l) => l.quotationValue ?? l.saleValue),
    salesValue: sum(won, (l) => l.saleValue),
    leadToQuote: pct(quoted.length, leads.length),
    quoteToSale: pct(won.length, quoted.length),
    leadToSale: pct(won.length, leads.length),
  };
}

/** The funnel numbers for each value of a lead field (product line, industry, source...), most leads first. */
export function salesBy(leads: Lead[], key: (l: Lead) => string): { label: string; stats: SalesStats }[] {
  return [...groupBy(leads, key)]
    .map(([label, g]) => ({ label, stats: salesFunnel(g) }))
    .sort((a, b) => b.stats.leads - a.stats.leads);
}

/** Sources that are social media platforms (the rest: website, email, events, referrals). */
export const SOCIAL_SOURCES = ["LinkedIn", "Instagram", "Facebook", "YouTube", "Social Media", "Meta Ads"];
