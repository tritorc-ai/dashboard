# Email sign-in codes for the TRITORC sign-in

Adds **"Email me a sign-in code"** to the sign-in page that guards both dashboards (social.tritorc.com and
seodashboard.tritorc.com). Passwords keep working exactly as before; the code is a second way in.

The sign-in service itself lives in the `SEO-Analysis` repository (`auth/`) and runs on the Lightsail server from
`/opt/tritorc/auth` (systemd service `tritorc-auth`). These files ride along with this repository because the server
already pulls it automatically into `/opt/tritorc-social`.

## Turn it on (once, on the server)

```
sudo bash /opt/tritorc-social/deploy/sign-in-codes/install.sh
```

It copies the Brevo key from `/etc/tritorc/social.env` into `/etc/tritorc/auth.env`, adds `otp.mjs` next to the
sign-in service, wires it into `server.mjs` with seven small anchored edits (`add-otp.mjs`; nothing is changed if the
file does not look as expected), restarts the service and checks the button is there. If anything fails, the previous
files are put back. Run it again after changing `otp.mjs`.

## How it behaves

- Type your email (or username, if the account has an `email` field) and press **Email me a sign-in code**. A 6-digit
  code arrives from the Brevo sender (contact@tritorc.net). It works once, for 10 minutes.
- Five wrong guesses burn the code. One code per minute and five per hour per account; thirty per hour per network.
  Wrong codes count towards the same 15-minute lock-out as wrong passwords.
- Only a hash of the code is stored (MongoDB collection `login_codes` in `tritorc_auth`, cleared automatically).
- The pages never say whether an address has an account; disabled accounts get nothing.
- A code from the person's own inbox stands in for a temporary password, so new users can sign in by code without
  choosing a password first. Their temporary password still forces a password change if they use it.
- Dashboard access (roles, SEO/Social) is unchanged.
- Without `BREVO_API_KEY` in `/etc/tritorc/auth.env` the button is simply not shown.

Microsoft 365 held the test email for about two and a half minutes before it reached the inbox; adding
contact@tritorc.net (Brevo) to the tenant's allowed senders would make codes arrive faster.

## Settings (`/etc/tritorc/auth.env`)

| Key | |
|---|---|
| `BREVO_API_KEY` | required (copied by `install.sh`) |
| `AUTH_SENDER_EMAIL` | optional sender; otherwise `REPORT_SENDER_EMAIL`, otherwise the first active Brevo sender |
| `AUTH_SENDER_NAME` | optional, default `TRITORC` |

## Undo

The installer prints the backup folder (`/root/tritorc-auth-before-otp-…`). Copy its `server.mjs` back to
`/opt/tritorc/auth/` and `sudo systemctl restart tritorc-auth`. Or just remove `BREVO_API_KEY` from
`/etc/tritorc/auth.env` and restart: the button disappears and only passwords are offered.
