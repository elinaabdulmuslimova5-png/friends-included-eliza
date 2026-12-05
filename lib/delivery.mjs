import { createSign } from "node:crypto";
import { approvalMessage, staff, projects, status } from "../public/finance.mjs";
import { fetchJson } from "./store.mjs";

const salesHeader = ["Reference","Submitted at","Salesperson","Customer","Project","Description","Amount EUR",
  "Proposed Richard %","Proposed Anastasia %","Proposed Jean-Claude %","Approved Richard %","Approved Anastasia %",
  "Approved Jean-Claude %","Richard earned EUR","Anastasia earned EUR","Jean-Claude earned EUR",
  "Total commission EUR","Status","Decided at","Submission channel"];
const expenseHeader = ["Reference","Submitted at","Reporter","Description","Category","Amount EUR",
  "Proposed allocation","Final allocation","Status","Decided at","Submission channel"];

export function mirrorRow(record) {
  const project = projects[record.proposed_project];
  const final = projects[record.final_project] ?? "";
  const date = record.decided_at ?? "";
  if (record.kind === "sale") return {
    tab:"Sales", header:salesHeader,
    values:[record.ref,record.submitted_at,staff[record.submitted_by],record.customer,project,record.description,
      record.amount/100,...record.proposed_split.map(x=>x/100),...(record.approved_split?.map(x=>x/100) ?? ["","",""]),
      ...record.commissions.map(x=>x/100),record.commission_pool/100,status[record.status],date,record.source],
  };
  return {
    tab:"Expenses", header:expenseHeader,
    values:[record.ref,record.submitted_at,staff[record.submitted_by],record.description,record.category,
      record.amount/100,project,final,status[record.status],date,record.source],
  };
}

export function integrations(env) {
  let googleToken = null;
  let validUntil = 0;
  async function googleAccess() {
    if (googleToken && Date.now() < validUntil) return googleToken;
    if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_PRIVATE_KEY || !env.GOOGLE_SHEET_ID) {
      throw new Error("Google Sheets is not configured in Vercel.");
    }
    const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now()/1000);
    const audience = "https://oauth2.googleapis.com/token";
    const packet = b64({alg:"RS256",typ:"JWT"}) + "." + b64({
      iss:env.GOOGLE_SERVICE_ACCOUNT_EMAIL, scope:"https://www.googleapis.com/auth/spreadsheets",
      aud:audience,iat:now,exp:now+3600,
    });
    const signed = createSign("RSA-SHA256").update(packet).sign(env.GOOGLE_PRIVATE_KEY.replace(/\\n/g,"\n"),"base64url");
    const token = await fetchJson(audience, {
      method:"POST", headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:packet+"."+signed}),
    });
    googleToken = token.access_token;
    validUntil = Date.now()+Math.max(1,token.expires_in-60)*1000;
    return googleToken;
  }
  async function sync(record) {
    const sheet = mirrorRow(record);
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.GOOGLE_SHEET_ID ?? "")}`;
    const token = await googleAccess();
    const end = String.fromCharCode(64+sheet.header.length);
    const range = row => `${sheet.tab}!A${row}:${end}${row}`;
    await fetchJson(base+"/values:batchUpdate", {
      method:"POST", headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify({valueInputOption:"RAW",data:[
        {range:range(1),values:[sheet.header]},
        {range:range(record.sheet_row),values:[sheet.values]},
      ]}),
    });
  }
  async function telegram(chat, text) {
    if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Telegram is not configured in Vercel.");
    const result = await fetchJson(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({chat_id:chat,text}),
    });
    if (!result?.ok) throw new Error("Telegram did not accept the message.");
  }
  async function registerWebhook() {
    const host = env.VERCEL_PROJECT_PRODUCTION_URL;
    if (!host || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
      throw new Error("Telegram requires the production URL, bot token and webhook secret.");
    }
    const result = await fetchJson(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({url:new URL("/api/telegram","https://"+host).href,
        secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:["message"]}),
    });
    if (!result?.ok) throw new Error("Telegram did not accept the webhook.");
  }
  return { sync, telegram, registerWebhook };
}

export function integrationRunner(store, services) {
  async function run(ref, channel) {
    const task = await store.claim(ref,channel);
    if (!task) return;
    const {row,token} = task;
    let failure = null;
    try {
      if (channel === "sheets") await services.sync(row);
      else await services.telegram(row.notify_chat,approvalMessage(row));
    } catch (error) {
      const code = error.status ? ` (HTTP ${error.status})` : "";
      failure = (channel === "sheets" ? "Google Sheets update failed" : "Telegram delivery failed")+code+". Retry from the manager view.";
    }
    if (await store.finish(row,channel,token,failure)) await run(ref,channel);
  }
  return run;
}
