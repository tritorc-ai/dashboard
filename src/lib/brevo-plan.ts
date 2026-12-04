/** Brevo planning calendar: the email sends the team plans ahead, one row each. */
export interface BrevoPlanRow {
  id: string;
  /** planned send date, YYYY-MM-DD */
  date: string;
  /** HH:MM */
  time: string;
  name: string;
  subject: string;
  /** a Brevo list, segment or any words */
  audience: string;
  type: string;
  owner: string;
  status: string;
  /** the Brevo campaign number once it exists there, e.g. 864 */
  campaignId: string;
  notes: string;
}

export const PLAN_FIELDS = ["date", "time", "name", "subject", "audience", "type", "owner", "status", "campaignId", "notes"] as const;

export const PLAN_STATUSES = ["Idea", "Drafting", "In review", "Approved", "Scheduled in Brevo", "Sent", "Cancelled"];
export const PLAN_TYPES = ["Newsletter", "Promotional", "Outreach", "Follow-up", "Event invite", "Webinar invite", "Announcement", "Other"];
