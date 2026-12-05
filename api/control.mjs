import { createHmac, timingSafeEqual } from "node:crypto";
import { application, publicRecord } from "../lib/application.mjs";
import { InputError, staff } from "../public/finance.mjs";
import { integrations } from "../lib/delivery.mjs";
import { supabase } from "../lib/store.mjs";

const env = process.env;
const services = integrations(env);
const app = application(supabase(env),services);
const lifetime = 8*60*60;
const cookie = "fi_demo";

function constantEqual(a,b) {
  const left = Buffer.from(String(a ?? ""));
  const right = Buffer.from(String(b ?? ""));
  return left.length === right.length && timingSafeEqual(left,right);
}
function signature(payload) {
  if (!env.DEMO_SESSION_SECRET || env.DEMO_SESSION_SECRET.length < 32) {
    throw new InputError("The server demonstration session has not been configured.",503);
  }
  return createHmac("sha256",env.DEMO_SESSION_SECRET).update(payload).digest("base64url");
}
function selectRole(req,res,role) {
  if (!Object.hasOwn(staff,role)) throw new InputError("Select one of the five demonstration roles.");
  const payload = role + "." + (Math.floor(Date.now()/1000)+lifetime);
  const token = payload+"."+signature(payload);
  const secure = req.headers["x-forwarded-proto"] === "https" || env.VERCEL ? "; Secure" : "";
  res.setHeader("Set-Cookie",`${cookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${lifetime}${secure}`);
  return {role};
}
function readRole(req) {
  const token = (req.headers.cookie ?? "").split(";").map(x=>x.trim()).find(x=>x.startsWith(cookie+"="))?.slice(cookie.length+1);
  if (!token) return null;
  const [role,expiry,mac,extra] = token.split(".");
  if (extra || !Object.hasOwn(staff,role) || !/^\d+$/.test(expiry ?? "") ||
      Number(expiry) < Date.now()/1000 || !constantEqual(mac,signature(role+"."+expiry))) return null;
  return role;
}
async function json(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch { throw new InputError("Invalid JSON request."); }
  }
  let value = "";
  for await (const chunk of req) {
    value += chunk;
    if (value.length > 30_000) throw new InputError("This request is too large.",413);
  }
  try { return JSON.parse(value || "{}"); } catch { throw new InputError("Invalid JSON request."); }
}
const links = () => ({
  telegram:env.TELEGRAM_BOT_USERNAME ? "https://t.me/"+env.TELEGRAM_BOT_USERNAME.replace(/^@/,"") : null,
  sheets:env.GOOGLE_SHEET_ID ? "https://docs.google.com/spreadsheets/d/"+env.GOOGLE_SHEET_ID+"/edit" : null,
  github:env.PUBLIC_GITHUB_URL || null,
});
function response(res,code,body) {
  res.statusCode=code;
  res.setHeader("Content-Type","application/json; charset=utf-8");
  res.setHeader("Cache-Control","no-store");
  res.end(JSON.stringify(body));
}

export default async function handler(req,res) {
  const url = new URL(req.url,"http://local");
  const telegram = url.searchParams.get("hook") === "telegram";
  try {
    if (telegram) {
      if (req.method !== "POST") return response(res,405,{error:"Use POST."});
      if (!env.TELEGRAM_WEBHOOK_SECRET || !constantEqual(req.headers["x-telegram-bot-api-secret-token"],env.TELEGRAM_WEBHOOK_SECRET)) {
        return response(res,403,{error:"Invalid webhook verification."});
      }
      const update = await json(req);
      if (!Number.isSafeInteger(update.update_id)) return response(res,400,{error:"Invalid Telegram update."});
      await app.receive(update);
      return response(res,200,{ok:true});
    }
    if (req.method === "GET") {
      const role = readRole(req);
      return response(res,200,{role,links:links(),...(role ? await app.view(role) : {records:[]})});
    }
    if (req.method !== "POST") return response(res,405,{error:"Use GET or POST."});
    const origin = req.headers.origin;
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    if (origin && new URL(origin).host !== host) return response(res,403,{error:"Different origin."});
    const data = await json(req);
    if (!data || Array.isArray(data) || typeof data !== "object") throw new InputError("Invalid request.");
    if (data.action === "role") return response(res,200,selectRole(req,res,data.role));
    const role = readRole(req);
    if (!role) throw new InputError("Select your demonstration role first.",401);
    if (data.action === "submit") return response(res,201,publicRecord(await app.add(role,data)));
    if (data.action === "decide") return response(res,200,publicRecord(await app.decide(role,data)));
    if (data.action === "retry") return response(res,200,publicRecord(await app.retry(role,data)));
    if (data.action === "link") return response(res,200,await app.link(role,data));
    if (data.action === "connect-telegram") {
      if (role !== "svetlana" || !env.TELEGRAM_WEBHOOK_SECRET || !constantEqual(data.setupSecret,env.TELEGRAM_WEBHOOK_SECRET)) {
        throw new InputError("The Telegram setup key is invalid.",403);
      }
      await services.registerWebhook();
      return response(res,200,{ok:true});
    }
    return response(res,400,{error:"Choose a valid action."});
  } catch (error) {
    if (error instanceof InputError) return response(res,error.code,{error:error.message});
    console.error("Friends Included request failed", {mode:telegram?"telegram":"website",status:error.status ?? null});
    return response(res,503,{error:"The service did not finish this request. Reload to check the saved record before retrying."});
  }
}
