import { randomUUID } from "node:crypto";
import { InputError, reference } from "../public/finance.mjs";

const requestTimeout = 6500;

export async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(requestTimeout) });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error("Remote service returned an error.");
    error.status = response.status;
    error.remote = data;
    throw error;
  }
  return data;
}

export function supabase(env) {
  async function request(table, params, method = "GET", data, preference = "return=representation") {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new InputError("Supabase has not been configured.", 503);
    }
    const url = new URL("/rest/v1/" + table, env.SUPABASE_URL);
    url.search = new URLSearchParams(params ?? {});
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    return fetchJson(url, {
      method,
      headers: {
        apikey: key, ...(key.startsWith("sb_secret_") ? {} : {Authorization:"Bearer " + key}),
        "Content-Type":"application/json", Prefer:preference,
      },
      ...(data === undefined ? {} : { body:JSON.stringify(data) }),
    });
  }
  const recordParams = ref => ({ ref:"eq." + reference(ref) });
  const record = async ref => (await request("fi_records", recordParams(ref)))[0] ?? null;
  async function records(actor) {
    const own = actor === "svetlana" ? {} : { submitted_by:"eq." + actor };
    const result = [];
    for (let offset=0;;offset+=500) {
      const page = await request("fi_records", { ...own, order:"submitted_at.desc,ref.asc", offset, limit:500 });
      result.push(...page);
      if (page.length < 500) return result;
    }
  }
  async function create(item) {
    try { return (await request("fi_records", {}, "POST", item))[0]; }
    catch (error) {
      if (error.remote?.code !== "23505") throw error;
      if (item.telegram_update) {
        const [same] = await request("fi_records", {telegram_update:"eq." + item.telegram_update});
        if (same) return same;
      }
      throw new InputError("This transaction reference is already in use.", 409);
    }
  }
  async function approve(old, patch) {
    const [saved] = await request("fi_records", { ...recordParams(old.ref), version:"eq." + old.version,
      status:"eq." + old.status }, "PATCH", { ...patch, version:old.version+1, sheets_error:null });
    return saved ?? record(old.ref);
  }
  async function claim(ref, channel) {
    const token = randomUUID();
    const now = new Date();
    const [row] = await request("fi_records", {
      ...recordParams(ref), [channel+"_state"]:"in.(pending,failed)",
      or:`(${channel}_claim.is.null,${channel}_until.lt.${now.toISOString()})`,
    }, "PATCH", { [channel+"_claim"]:token, [channel+"_until"]:new Date(now.getTime()+60_000).toISOString() });
    return row ? { row, token } : null;
  }
  async function finish(row, channel, token, failure) {
    const match = { ...recordParams(row.ref), [channel+"_claim"]:"eq." + token };
    const release = { [channel+"_claim"]:null, [channel+"_until"]:null };
    const [sameVersion] = await request("fi_records", {...match, version:"eq."+row.version}, "PATCH", {
      ...release, [channel+"_state"]:failure ? "failed" : "sent", [channel+"_error"]:failure,
    });
    if (sameVersion) return false;
    if (channel === "sheets") {
      const [newVersion] = await request("fi_records", match, "PATCH", release);
      return Boolean(newVersion);
    }
    return false;
  }
  const telegramUser = async id => (await request("fi_telegram", { user_id:"eq." + id }))[0] ?? null;
  const employeeChat = async employee =>
    (await request("fi_telegram", { employee:"eq." + employee, select:"chat_id" }))[0]?.chat_id ?? null;
  async function rememberTelegram(id, chat) {
    return (await request("fi_telegram", { on_conflict:"user_id" }, "POST",
      { user_id:id, chat_id:chat, seen_at:new Date().toISOString() }, "resolution=merge-duplicates,return=representation"))[0];
  }
  async function link(id, actor) {
    try {
      const [linked] = await request("fi_telegram", { user_id:"eq." + id }, "PATCH", {employee:actor});
      if (!linked) throw new InputError("Ask this Telegram user to start the bot first.", 404);
      return linked;
    } catch (error) {
      if (error.remote?.code === "23505") throw new InputError("Unlink the current Telegram user for this employee first.", 409);
      throw error;
    }
  }
  const links = async () => request("fi_telegram", { employee:"not.is.null", select:"user_id,employee,seen_at", order:"employee" });
  return { record, records, create, approve, claim, finish, telegramUser, employeeChat, rememberTelegram, link, links };
}
