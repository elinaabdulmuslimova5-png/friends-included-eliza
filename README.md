# Friends Included finance

Eliza Abdulmuslimova

The website shows submissions, pending decisions and the project P&L. Select a seller to submit a sale, Kevin to record an expense, or Svetlana to review the register, allocate expenses and approve commission splits. The role selector is intentionally available for this fictional coursework. Keep real people, real transactions and confidential information out of this deployment.

## Set up the connected application

1. Use a Supabase project dedicated to this coursework. Execute [schema.sql](schema.sql) in its SQL Editor. The server uses the secret or service-role key and the browser has no database credentials. [Supabase API keys](https://supabase.com/docs/guides/api/api-keys)
2. Create a spreadsheet with tabs named **Sales** and **Expenses**. Delete an unused starter tab if necessary. Enable the Google Sheets API for the Google Cloud project, create a service account, and grant that account Editor access to this spreadsheet. Give the instructor Viewer access. Use a blank spreadsheet because the integration owns both tab grids and their row positions. A retry or decision rewrites the allocated row for that reference. [Google service accounts](https://developers.google.com/identity/protocols/oauth2/service-account) · [Write Sheets values](https://developers.google.com/workspace/sheets/api/guides/values)
3. Use a dedicated Telegram bot. In the new Vercel project connected to this repository, set the variables in [.env.example](.env.example). Use the repository root, the Other preset and the `public` output directory. Set independent random values for `DEMO_SESSION_SECRET` (at least 32 characters) and `TELEGRAM_WEBHOOK_SECRET` (ASCII letters, digits, underscore or hyphen). Paste the Google private key into the server environment with the PEM markers. Set `PUBLIC_GITHUB_URL` to this repository and `TELEGRAM_BOT_USERNAME` to the username alone. Redeploy after configuring environment variables. [Vercel Functions](https://vercel.com/docs/functions/runtimes/node-js)
4. As Svetlana, open **Telegram setup → Connect the bot webhook** and enter the webhook setup key configured in Vercel. Vercel must provide `VERCEL_PROJECT_PRODUCTION_URL`. The app uses that deployment’s production HTTPS endpoint. The included script also registers a chosen endpoint with `node setup-webhook.mjs https://YOUR-DEPLOYMENT.vercel.app` when the bot token and webhook secret are set in the shell environment. Keep both credentials out of the repository and terminal command history. [Telegram Bot API](https://core.telegram.org/bots/api#setwebhook)
5. In a private chat with the bot, send `/start`. The bot returns the user ID. In the site’s Telegram setup, acting as Svetlana, link that user ID to the fictional employee. Approval messages for bot entries go to the chat captured when each entry was submitted. For website entries, the employee’s current linked chat is resolved at the decision and saved for any retry.

## Confirm the live tests

Start with an empty project and mirror. Complete a practice submission to establish the four-way integration on a separate development setup if possible. Before official testing, remove only identified practice records from the dedicated database and their matching Sheets rows.

For official Test 1, send the following in a real Telegram chat. First use the Richard link. Reassign the same Telegram ID to Kevin before sending the expense.

```text
/sale S01 | Olivia Rose | A | One proud uncle and an emotional grandmother | 1000 | 50/30/20
/expense E01 | Rented suit and fake pearl necklace for the relatives | Materials | 120 | A
```

Add the other supplied Test 1 records using the website and make the manager decisions. Check the original Telegram chat for both decision messages. Before approval the company result is −€300.00. After approval, project results are €700.00 and €1,800.00 and the company result is €2,400.00.

Keep those rows for Test 2. Enter S03–S05 and E04–E07 on the website. Link Jean-Claude before S03 approval and link Kevin before allocation decisions for E04 and E05. Confirm that the S03 message shows the changed split with €30.00, €45.00 and €75.00. Confirm that E05 reports the €90.00 allocation change from A to B.

After both tests, the company result is €3,930.00, which reconciles €2,050.00 for A plus €2,180.00 for B less €160.00 overhead and €140.00 awaiting allocation. Commissions are €140.00, €175.00 and €215.00. S05 is still pending. Leave those records in the live application.

## Failure checks

The local suite runs with `npm test`. It checks both case scenarios, the role boundaries, the commission rounding order, duplicate references, repeated approval, source-chat retention and retry behavior using controlled transport stubs. The tests do not insert any records into a production database.

In a dedicated integration test setup, briefly remove the service account’s write access before entering a fictional practice transaction. Confirm the application retains the transaction and shows the Sheets failure. Restore write access and retry from Svetlana’s view. The mirror should contain one row and financial totals should be unchanged by the retry. To exercise a Telegram failure, block the bot after linking a test recipient and before an approval. Check that the approval remains saved with a failed notification. Unblock, send `/start` again, and retry from the manager view.
