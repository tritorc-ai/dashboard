import type { BrevoCampaign } from "@/lib/server/brevo-api";

/**
 * Email funnel: every sent Brevo campaign sits in one of three stages.
 *  TOFU  top of funnel     people meet Tritorc: newsletters, news, tips, greetings
 *  MOFU  middle            people weigh us up: case studies, webinars, guides, product information
 *  BOFU  bottom            people are asked to act: quotation, offer, demo, order
 * The stage is guessed from the campaign name, subject and tag, and can be changed by hand (saved for the team).
 */
export type EmailStage = "TOFU" | "MOFU" | "BOFU";
export const EMAIL_STAGES: EmailStage[] = ["TOFU", "MOFU", "BOFU"];

export const EMAIL_STAGE_INFO: Record<EmailStage, { name: string; goal: string; examples: string }> = {
  TOFU: { name: "Top of funnel · Awareness", goal: "People get to know Tritorc and the problems we solve", examples: "Newsletters · industry news · tips · festival greetings · blog digests" },
  MOFU: { name: "Middle of funnel · Consideration", goal: "People weigh up how Tritorc solves their problem", examples: "Case studies · webinars and events · guides · product and application stories" },
  BOFU: { name: "Bottom of funnel · Decision", goal: "People choose a supplier and ask for a quote", examples: "Quotation or offer mails · demos · price lists · follow-ups · order reminders" },
};

const BOFU_RX = /\bquot|\brfq\b|offer|discount|pric|\bdemo\b|book (a|your)|\bbuy\b|order|enquir|inquir|limited (time|period)|special deal|\bdeal\b|promo|get in touch|contact us|request (a|your)|follow[- ]?up|reminder/i;
const MOFU_RX = /case stud|success stor|webinar|webcast|compar|guide|white ?paper|solution|how (to|we|it)|\bvs\b|catalog|brochure|feature|applications?\b|invit|regist|launch|introduc|product|series|explained|benefit|training|exhibition|expo\b|adipec|event|visit us|meet us/i;

export function guessStage(c: Pick<BrevoCampaign, "name" | "subject" | "tag">): EmailStage {
  const text = `${c.name} ${c.subject} ${c.tag}`;
  if (BOFU_RX.test(text)) return "BOFU";
  if (MOFU_RX.test(text)) return "MOFU";
  return "TOFU";
}

export interface EmailStats {
  campaigns: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  unsubscribed: number;
  complaints: number;
  deliveryRate: number | null;
  openRate: number | null;
  clickRate: number | null;
  /** unique clickers as a share of unique openers */
  clickToOpen: number | null;
  bounceRate: number | null;
  unsubRate: number | null;
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

export function emailStats(list: BrevoCampaign[]): EmailStats {
  const sum = (f: (c: BrevoCampaign) => number) => list.reduce((t, c) => t + f(c), 0);
  const sent = sum((c) => c.sent);
  const delivered = sum((c) => c.delivered);
  const opened = sum((c) => c.opens);
  const clicked = sum((c) => c.clicks);
  const bounced = sum((c) => c.softBounces + c.hardBounces);
  const unsubscribed = sum((c) => c.unsubscribes);
  return {
    campaigns: list.length,
    sent,
    delivered,
    opened,
    clicked,
    bounced,
    unsubscribed,
    complaints: sum((c) => c.complaints),
    deliveryRate: ratio(delivered, sent),
    openRate: ratio(opened, delivered),
    clickRate: ratio(clicked, delivered),
    clickToOpen: ratio(clicked, opened),
    bounceRate: ratio(bounced, sent),
    unsubRate: ratio(unsubscribed, delivered),
  };
}
