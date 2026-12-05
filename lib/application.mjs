import { calculate, decision, euro, InputError, projects, reference, staff, status, submission } from "../public/finance.mjs";
import { integrationRunner } from "./delivery.mjs";

export function application(store, services) {
  const run = integrationRunner(store,services);
  const process = async (ref, channel) => {
    try { await run(ref,channel); }
    catch { /* The persisted financial transaction remains authoritative. Its pending status can be retried. */ }
  };
  function manager(actor) {
    if (actor !== "svetlana") throw new InputError("Only Svetlana can perform this action.",403);
  }
  async function add(actor,data,telegram) {
    const ready = submission(actor,data,telegram ? "telegram" : "web",telegram?.chat);
    if (telegram) ready.telegram_update = telegram.updateId;
    const saved = await store.create(ready);
    await process(saved.ref,"sheets");
    return await store.record(saved.ref) ?? saved;
  }
  async function decide(actor,data) {
    manager(actor);
    const old = await store.record(reference(data.ref));
    if (!old) throw new InputError("Transaction not found.",404);
    const patch = decision(actor,old,data,old.origin_chat ? null : await store.employeeChat(old.submitted_by));
    if (!patch) return old;
    const saved = await store.approve(old,patch);
    await Promise.all([process(saved.ref,"sheets"),process(saved.ref,"notify")]);
    return await store.record(saved.ref) ?? saved;
  }
  async function retry(actor,data) {
    manager(actor);
    const ref = reference(data.ref);
    if (!["sheets","notify"].includes(data.channel)) throw new InputError("Select Google Sheets or Telegram.");
    if (!await store.record(ref)) throw new InputError("Transaction not found.",404);
    await process(ref,data.channel);
    return store.record(ref);
  }
  async function view(actor) {
    const records = await store.records(actor);
    const result = {records:records.map(publicRecord)};
    if (actor !== "svetlana") return result;
    const links = (await store.links()).map(({user_id,employee})=>({employee,lastDigits:user_id.slice(-3)}));
    return {...result, totals:calculate(records), telegramLinks:links};
  }
  async function link(actor,data) {
    manager(actor);
    const id = String(data.userId ?? "").trim();
    if (!/^\d{1,20}$/.test(id)) throw new InputError("Enter the numeric Telegram user ID.");
    const employee = data.employee || null;
    if (employee && !Object.hasOwn(staff,employee)) throw new InputError("Select a fictional employee.");
    const result = await store.link(id,employee);
    return {user_id:result.user_id,employee:result.employee};
  }
  async function receive(update) {
    const message = update.message;
    if (!message?.from?.id || message.chat?.type !== "private" || !message.chat?.id) return;
    const id = String(message.from.id), chat = String(message.chat.id);
    const text = String(message.text ?? "").trim();
    if (/^\/(?:start|id)(?:\s|$)/i.test(text)) {
      await store.rememberTelegram(id,chat);
      await services.telegram(chat,`Your Telegram user ID is ${id}. Ask Svetlana to link it to a fictional employee.\n\n${help}`);
      return;
    }
    const user = await store.telegramUser(id);
    if (!user?.employee) {
      await services.telegram(chat,"Your Telegram account is not linked. Send /start, then ask Svetlana to link your user ID.");
      return;
    }
    if (!/^\/(sale|expense)\b/i.test(text)) {
      await services.telegram(chat,help);
      return;
    }
    let recorded;
    try {
      const input = parseTelegram(text);
      recorded = await add(user.employee,input,{chat,updateId:String(update.update_id)});
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      await services.telegram(chat,"Please correct the entry. "+error.message);
      return;
    }
    await services.telegram(chat,`Saved ${recorded.ref}, ${euro(recorded.amount)}. ${projects[recorded.proposed_project]}. ${status[recorded.status]}.`);
  }
  return { add, decide, retry, view, link, receive };
}

const help = "Separate each field with |. Amounts are in euros.\n/sale REF | Customer | A or B | Description | Amount | Richard / Anastasia / Jean-Claude\n/expense REF | Description | Materials, Travel or Other | Amount | A, B or overhead";

export function parseTelegram(text) {
  const match = text.match(/^\/(sale|expense)\s+([\s\S]+)$/i);
  if (!match) throw new InputError(help);
  const fields = match[2].split("|").map(value=>value.trim());
  if (match[1].toLowerCase() === "sale" && fields.length === 6) {
    const [ref,customer,project,description,amount,shares] = fields;
    return {kind:"sale",ref,customer,project:project.toUpperCase(),description,amount,shares:shares.split("/").map(s=>s.trim().replace(/%$/,""))};
  }
  if (match[1].toLowerCase() === "expense" && fields.length === 5) {
    const [ref,description,category,amount,project] = fields;
    const target = project.toLowerCase();
    return {kind:"expense",ref,description,category:category[0]?.toUpperCase()+category.slice(1).toLowerCase(),
      amount,project:["overhead","company overhead"].includes(target) ? "overhead" : project.toUpperCase()};
  }
  throw new InputError(help);
}

export function publicRecord(record) {
  const {
    origin_chat, notify_chat, telegram_update, sheets_claim, sheets_until, notify_claim, notify_until, ...visible
  } = record;
  return visible;
}
