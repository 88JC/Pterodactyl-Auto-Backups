<h1 align="center">Pterodactyl Auto Backups</h1>

<p align="center">
  <img src="./assets/banner.png" width="100%" alt="A server stack connected to a backup archive and an email envelope">
</p>

<p align="center">
  Schedule Pterodactyl backups, receive archives by email, and track progress in Discord.<br>
  Built with TypeScript and Node.js.
</p>

## Features

- [x] Back up all accessible servers or choose specific ones.
- [x] Process one server at a time and retry confirmed failures.
- [x] Email a report for each completed backup with an optional `.tar.gz` attachment.
- [x] Get status notifications and a run summary in Discord.
- [x] Rotate older backups only after a successful replacement.

## Screenshots

Sample backup reports on desktop and mobile, alongside a preview of the Discord notifications. Select an image to see it at full size.

<p align="center">
  <a href="./assets/screenshots/email-desktop.png"><img src="./assets/screenshots/email-desktop.png" width="43%" alt="Desktop email with the backup details, attached archive, and Download button"></a>
  <a href="./assets/screenshots/email-mobile.png"><img src="./assets/screenshots/email-mobile.png" width="21%" alt="Mobile email with a full-width Download button and stacked server details"></a>
  <a href="./assets/screenshots/discord-notifications.png"><img src="./assets/screenshots/discord-notifications.png" width="32%" alt="Discord preview showing the backup queue, completion notification, and run summary"></a>
</p>

## Quick Start

You'll need **Node.js 22.15+**, **npm**, and **Bash** (Git Bash on Windows).

1. **Install** from the project directory. The installer builds the app and creates `.env` if missing.

   ```bash
   bash install.sh
   ```

2. **Edit `.env`** with your panel URL and a **Client API key** from your account's **API Credentials** page. The account needs permission to list and create backups.

   ```dotenv
   PANEL_URL=https://panel.example.com
   PANEL_API_KEY=ptlc_your_client_key
   DISCORD_WEBHOOK_URL=
   SMTP_HOST=smtp.example.com
   SMTP_PORT=587
   SMTP_USER=
   SMTP_PASS=
   EMAIL_FROM=backups@example.com
   EMAIL_TO=admin@example.com
   EMAIL_MAX_MIB=15
   ```

   **Email** — Replace the sample addresses and enter your SMTP credentials. Use port 587 for STARTTLS or 465 for implicit TLS. Leave `EMAIL_TO` blank to disable email. Test with `bash start.sh --test-email`.

   Each report includes a responsive dark HTML layout and a plain-text version. It shows the server name and ID, API username, backup name and ID, completion time in your configured time zone, size, duration, and checksum. The username is marked as the owner only when confirmed by the panel.

   **Attachments** — Grant backup download permission. Set `EMAIL_MAX_MIB=0` for reports only. The default limit is 15 MiB before email encoding. Allow extra space for encoding when choosing a limit. Oversized archives stay on the panel and the email explains why the file was omitted. A failed download or SMTP submission skips cleanup for that server.

   **Download** uses a fresh, temporary HTTPS link from the panel. Anyone with that link may download the archive until it expires. The attached file remains available in the email. If no link is available, the email omits the button. Details-only reports omit direct downloads.

   **Discord** — Paste a webhook URL from **Channel Settings → Integrations → Webhooks**. Notifications show backup size and duration per server and for the entire run. Archives, filenames, checksums, and download links stay out of Discord. Leave the URL blank to disable notifications.

3. **Check access**, then start the scheduler. The dry run checks server quotas without creating or deleting backups.

   ```bash
   bash start.sh --dry-run
   bash start.sh
   ```

   Keep the process running. The default schedule is **daily at 00:00 Asia/Jakarta**.

> [!IMPORTANT]
> Keep your `.env` private. Choose a trusted email recipient because server archives can contain credentials and player data.

## Commands

| Command | Action |
| --- | --- |
| `bash start.sh --once` | Run one backup cycle now. |
| `bash start.sh --test-webhook` | Send a test message to Discord. |
| `bash start.sh --test-email` | Send an SMTP test email without creating a backup. |
| `bash start.sh --dry-run` | Preview server selection and check quotas. |
| `bash start.sh` | Start the scheduler. |

<details>
<summary><strong>Customize the schedule, servers, and retention</strong></summary>

Edit these settings in `.env` and restart the scheduler. See [.env.example](.env.example) for all defaults.

- **Schedule** — Set `BACKUP_CRON="0 0 * * *"` and `TIMEZONE=Asia/Jakarta` to run daily at 00:00 Jakarta time.
- **Servers** — Set `INCLUDE_SERVERS=a1b2c3d4,e5f6a7b8` to select specific server IDs. Leave it empty for all servers in scope. `EXCLUDE_SERVERS` takes priority.
- **Scope** — Use `SERVER_SCOPE=user` for your own and shared servers. Administrators can use `admin-all` for the entire panel.
- **Retention** — `KEEP_BACKUPS=0` disables deletion. To keep three automated backups, set `KEEP_BACKUPS=3`, grant delete permission, and reserve four slots in addition to any manual or locked backups. The extra slot lets the new backup finish before the oldest eligible backup is removed.

</details>

## License

This project is open-sourced under the MIT License - see the [LICENSE](LICENSE) file for details.
