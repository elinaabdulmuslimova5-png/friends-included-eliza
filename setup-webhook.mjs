const site = process.argv[2];
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!site || !token || !secret || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
  process.stderr.write("Set the bot token and webhook secret in the environment. Pass the production HTTPS URL.\n");
  process.exitCode = 1;
} else {
  try {
    const url = new URL("/api/telegram",site);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error();
    const answer = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({url:url.href,secret_token:secret,allowed_updates:["message"]}),
      signal:AbortSignal.timeout(10000),
    });
    const result = await answer.json();
    if (!answer.ok || !result.ok) throw new Error();
    console.log("The Telegram webhook is registered.");
  } catch {
    process.stderr.write("Webhook registration failed. Check the bot token, secret and deployment URL.\n");
    process.exitCode=1;
  }
}
