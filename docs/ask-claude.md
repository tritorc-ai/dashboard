# Ask Claude

An **Ask Claude** button in the header opens a side panel where anyone signed in can ask questions about the dashboard's numbers
(posts, followers, website traffic, Meta ads, Lead Desk totals, planning and content calendars) in plain English.

- The server calls Anthropic's API itself (`src/lib/server/ask-claude.ts`); the key never reaches a browser.
- Claude only gets read-only tools that run on the server against the dashboard's own data. It cannot change anything.
- Email addresses and phone numbers are removed from anything sent to Claude.
- Settings > **Ask Claude** (administrators only): API key, model, questions per day for the whole team (default 100), on/off, test
  button and the recent questions. The key is saved in `data/ask-claude-key.json` (git-ignored); `ANTHROPIC_API_KEY` in
  `/etc/tritorc/social.env` wins if set. Settings and the usage log are `data/ask-claude.json` and `data/ask-claude-log.jsonl`.
- The sign-in only passes the person's role to this app, not their name, so the daily limit is shared by the whole team.
- `ANTHROPIC_BASE_URL` can point at a test server instead of api.anthropic.com.

Getting a key: console.anthropic.com > Plans and billing (add credit) > API keys. The API is billed by use, separately from the Claude chat subscription.
