/** Activity calendar: every marketing activity (not just social posts) in one spreadsheet. */
export interface ActivityRow {
  id: string;
  /** planning date */
  date: string;
  desc: string;
  responsible: string;
  launchDate: string;
  /** HH:MM */
  launchTime: string;
  category: string;
  media: string;
  platform: string;
}

export const ACTIVITY_FIELDS = ["date", "desc", "responsible", "launchDate", "launchTime", "category", "media", "platform"] as const;

/** Sheet (category) -> allowed types of media and suggested platforms. */
export const ACTIVITY_CATEGORIES: { name: string; media: string[]; platforms: string[] }[] = [
  { name: "YouTube", media: ["Video", "Short"], platforms: ["YouTube"] },
  { name: "Event", media: ["Exhibition", "Conference", "Seminar", "Roadshow"], platforms: ["Offline", "Online"] },
  { name: "Webinar", media: ["Webinar"], platforms: ["Zoom", "Microsoft Teams", "Google Meet", "LinkedIn Live", "YouTube Live"] },
  { name: "Promotional", media: ["Promotional"], platforms: ["Email", "LinkedIn", "Facebook", "Instagram", "WhatsApp channel", "Website"] },
  { name: "Outreach", media: ["Outreach"], platforms: ["Email", "LinkedIn", "WhatsApp", "Phone"] },
  { name: "Social media", media: ["Pic post", "Carousel", "Video", "Article", "Text post"], platforms: ["LinkedIn", "Facebook", "Instagram", "WhatsApp channel"] },
  { name: "Blog", media: ["Blog"], platforms: ["Website"] },
  { name: "Newsletter", media: ["Newsletter"], platforms: ["Email"] },
  { name: "Whitepaper", media: ["Whitepaper"], platforms: ["Website", "Email"] },
  { name: "Case study", media: ["Case study"], platforms: ["Website", "LinkedIn", "Email"] },
];

import type { Post } from "./types";

/** A published post shown as a read-only row. Responsible comes from the platform export or from the team's override. */
export interface AutoActivityRow extends ActivityRow {
  auto: true;
  url: string;
}

const MEDIA: Record<string, string> = { Image: "Pic post", Carousel: "Carousel", Document: "Carousel", Video: "Video", Reel: "Video", Text: "Text post", Post: "Text post", Poll: "Text post" };

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Turns the posts the dashboard already fetches (YouTube, LinkedIn, Facebook, Instagram) into activity rows. */
export function postsToActivity(posts: Post[], responsible: Record<string, string>): AutoActivityRow[] {
  return posts
    .filter((p) => !p.paid)
    .map((p) => {
      const d = new Date(p.publishedAt);
      const youtube = p.platform === "YouTube";
      const day = localDate(d);
      return {
        id: p.id,
        auto: true as const,
        url: p.url && p.url !== "#" ? p.url : "",
        date: day,
        desc: p.caption.replace(/\s+/g, " ").trim(),
        responsible: responsible[p.id] ?? p.postedBy ?? "",
        launchDate: day,
        launchTime: p.timeKnown === false ? "" : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
        category: youtube ? "YouTube" : "Social media",
        media: youtube ? (p.format === "Short" ? "Short" : "Video") : (MEDIA[p.format] ?? "Pic post"),
        platform: p.platform,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.launchTime.localeCompare(a.launchTime));
}
