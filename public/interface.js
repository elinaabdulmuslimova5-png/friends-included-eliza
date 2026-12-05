import { categories, euro, projects, salespeople, staff, status } from "./finance.mjs";

const view = document.querySelector("#view");
const roles = document.querySelector("#roles");
const feedback = document.querySelector("#feedback");
const services = document.querySelector("#integration-links");
const esc = value => String(value ?? "").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const labels = {sheets:"Google Sheets",notify:"Telegram"};
const date = value => value ? new Date(value).toLocaleString("en-GB") : "—";
const choices = (entries,active) => Object.entries(entries).map(([key,title])=>
  `<option value="${esc(key)}"${active===key?" selected":""}>${esc(title)}</option>`).join("");
roles.insertAdjacentHTML("beforeend",choices(staff));
let session;
let revision = 0;

async function request(data) {
  const opt = data ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)} : {};
  const res = await fetch("/api/control",opt);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "The request did not complete.");
  return json;
}
function inform(text,isError=false) {
  feedback.textContent=text;
  feedback.hidden=!text;
  feedback.toggleAttribute("data-error",isError);
}
function splitBox(values) {
  return `<fieldset class="full"><legend>Commission shares</legend><div class="shares">${salespeople.map((key,i)=>
    `<label>${esc(staff[key].split(" ")[0])} %<input type="number" step="0.01" min="0" max="100" name="s${i}" value="${values ? values[i]/100 : ""}" required></label>`).join("")}</div></fieldset>`;
}
function form(kind) {
  const sale=kind==="sale";
  const fields=`<label>Reference<input name="ref" maxlength="40" required autocomplete="off"></label>
    <label>Amount (EUR)<input type="number" min="0.01" max="9999999.99" step="0.01" name="amount" required></label>
    ${sale ? '<label>Customer<input name="customer" maxlength="500" required></label>' :
      `<label>Category<select name="category" required><option value="">Choose category</option>${choices(Object.fromEntries(categories.map(value=>[value,value])))}</select></label>`}
    <label>${sale?"Project":"Proposed allocation"}<select name="project" required><option value="">Choose allocation</option>${choices(sale?{A:projects.A,B:projects.B}:projects)}</select></label>
    <label class="full">Description<textarea name="description" maxlength="500" required></textarea></label>
    ${sale ? splitBox() : ""}`;
  return `<section class="panel"><h2>${sale?"Report a sale":"Record an expense"}</h2><form data-action="submit" data-kind="${kind}">
    <div class="fields">${fields}</div><button class="form-action">Save ${kind}</button></form></section>`;
}
function card(title,value,description) {
  return `<article class="metric"><h3>${esc(title)}</h3><strong>${euro(value)}</strong><small>${esc(description)}</small></article>`;
}
function dashboard(data) {
  const rollup = [
    ["Approved income",data.projects.A.revenue,data.projects.B.revenue,data.company.revenue],
    ["Commission expense",data.projects.A.commission,data.projects.B.commission,data.company.commission],
    ["Allocated project expenses",data.projects.A.expenses,data.projects.B.expenses,data.projects.A.expenses+data.projects.B.expenses],
    ["Company overhead",null,null,data.overhead],
    ["Expenses awaiting allocation",null,null,data.unallocated],
    ["Result",data.projects.A.result,data.projects.B.result,data.company.result],
  ];
  return `<div class="cards">${card(projects.A,data.projects.A.result,"Project A result")}
    ${card(projects.B,data.projects.B.result,"Project B result")}
    ${card("Company result",data.company.result,`Pending sales excluded: ${euro(data.pendingSales)}`)}</div>
    <section class="split"><div class="panel"><h2>Profit and loss</h2><div class="scroll"><table><thead><tr>
    <th scope="col">EUR</th><th scope="col">Project A</th><th scope="col">Project B</th><th scope="col">Company</th></tr></thead>
    <tbody>${rollup.map(([title,...amounts])=>`<tr><th scope="row">${esc(title)}</th>${amounts.map(amount=>`<td>${amount===null?"—":euro(amount)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div>
    <div class="panel"><h2>Commission earned</h2><div class="scroll"><table><thead><tr><th scope="col">Salesperson</th><th scope="col">EUR</th></tr></thead>
    <tbody>${salespeople.map((key,i)=>`<tr><th scope="row">${esc(staff[key])}</th><td>${euro(data.earned[i])}</td></tr>`).join("")}
    <tr><th scope="row">Total</th><td>${euro(data.company.commission)}</td></tr></tbody></table></div></div></section>`;
}
const detail = (title,value) => `<div><dt>${esc(title)}</dt><dd>${esc(value)}</dd></div>`;
function delivery(record,manager) {
  const messages = {pending:"Sync pending",failed:"Sync failed",sent:"Synced",no_recipient:"No Telegram recipient linked",not_required:"No decision message required"};
  const stateText = (key,state) => key==="notify" ? ({pending:"Notification pending",failed:"Notification failed",sent:"Sent"}[state] ?? messages[state]) : messages[state];
  return ["sheets","notify"].map(channel=>{
    const state=record[channel+"_state"];
    const failed=["failed","pending"].includes(state);
    return `<div class="mini"><span>${labels[channel]} <span class="badge ${failed?"warn":""}">${esc(stateText(channel,state))}</span></span>
      ${manager&&failed?`<form data-action="retry" data-ref="${esc(record.ref)}" data-channel="${channel}"><button class="secondary">Retry ${labels[channel]}</button></form>`:""}
      ${record[channel+"_error"]?`<small>${esc(record[channel+"_error"])}</small>`:""}</div>`;
  }).join("");
}
function recordView(record,manager) {
  const sale=record.kind==="sale";
  const pending=["pending","awaiting"].includes(record.status);
  const titles = sale ? [
    ["Customer",record.customer],["Project",projects[record.proposed_project]],
    ["Proposed split",record.proposed_split.map(x=>x/100+"%").join(" / ")],
    ["Approved split",record.approved_split?.map(x=>x/100+"%").join(" / ") ?? "—"],
    ["Commission earned",record.commissions.map(euro).join(" / ")],
  ] : [["Category",record.category],["Proposed allocation",projects[record.proposed_project]],["Final allocation",projects[record.final_project] ?? "—"]];
  const action = manager && pending ? `<form class="outcome" data-action="decide" data-kind="${record.kind}" data-ref="${esc(record.ref)}">
    ${sale?splitBox(record.proposed_split):`<label>Final allocation<select name="project">${choices(projects,record.proposed_project)}</select></label>`}
    <button class="form-action">${sale?"Approve sale":"Confirm allocation"}</button></form>` : "";
  return `<details id="ref-${esc(record.ref)}"><summary>${esc(record.ref)} · ${euro(record.amount)} <span class="badge ${pending?"warn":""}">${status[record.status]}</span></summary>
    <div class="record"><p>${esc(record.description)}</p><dl class="row-details">${[
      ["Submitted by",staff[record.submitted_by]],["Submitted",date(record.submitted_at)],["Channel",record.source==="telegram"?"Telegram":"Website"],...titles,
      ["Decision date",date(record.decided_at)],
    ].map(([label,value])=>detail(label,value)).join("")}</dl>${delivery(record,manager)}${action}</div></details>`;
}
function managerSetup(list) {
  return `<section class="panel"><h2>Telegram setup</h2>
    <p class="muted">Ask the employee to start the bot and send you the user ID it displays. A reassignment leaves earlier Telegram submissions tied to their original chat.</p>
    <form class="setup-form" data-action="link"><div class="fields">
      <label>Telegram user ID<input name="userId" inputmode="numeric" pattern="[0-9]{1,20}" required></label>
      <label>Fictional employee<select name="employee"><option value="">Unlink user</option>${choices(staff)}</select></label>
    </div><button class="form-action">Save link</button></form>
    <div class="tight">${list.length?list.map(item=>`<p>${esc(staff[item.employee])} · Telegram ID ending ${esc(item.lastDigits)}</p>`).join(""):"<p>No Telegram users linked.</p>"}</div>
    <details><summary>Connect the bot webhook</summary><div class="record">
      <p class="muted">Deployment setup only. Use the webhook setup key configured in Vercel.</p>
      <form class="setup-form" data-action="connect-telegram">
        <label>Webhook setup key<input name="setupSecret" type="password" maxlength="256" autocomplete="off" required></label>
        <button class="form-action">Register webhook</button>
      </form></div></details></section>`;
}
function render(saved) {
  session=saved;
  roles.value=saved.role ?? "";
  services.replaceChildren();
  for(const [key,name] of [["telegram","Telegram bot"],["sheets","Google Sheets"],["github","GitHub"]]) {
    const href=saved.links?.[key];
    if (!href || !href.startsWith("https://")) continue;
    const a=document.createElement("a"); a.href=href; a.textContent=name; services.append(a);
  }
  if(!saved.role) { view.innerHTML='<p class="empty">Select a role to open the workspace.</p>'; return; }
  const manager=saved.role==="svetlana";
  const records=saved.records.map(item=>recordView(item,manager));
  const awaiting=saved.records.filter(item=>["pending","awaiting"].includes(item.status)).length;
  const ordered=manager?[...saved.records.filter(x=>["pending","awaiting"].includes(x.status)),...saved.records.filter(x=>!["pending","awaiting"].includes(x.status))].map(item=>recordView(item,true)):records;
  view.innerHTML=`${manager?dashboard(saved.totals):form(saved.role==="kevin"?"expense":"sale")}
    <section><h2>${manager?"Transaction register":"My submissions"}</h2>
    ${manager?`<p class="muted">${awaiting} awaiting a decision · ${records.length} saved transactions</p>`:""}
    ${ordered.length?ordered.join(""):'<p class="empty">No transactions recorded for this view.</p>'}</section>
    ${manager?managerSetup(saved.telegramLinks ?? []):""}`;
}
async function refresh(expected=revision) {
  const saved=await request();
  if (expected !== revision) return;
  render(saved);
}
roles.addEventListener("change",async()=>{
  const role=roles.value;
  if(!role) { roles.value=session?.role ?? ""; return; }
  const id=++revision;
  inform("");
  roles.disabled=true;
  try { await request({action:"role",role}); await refresh(id); }
  catch(error) { view.replaceChildren(); inform(error.message,true); }
  finally { roles.disabled=false; }
});
view.addEventListener("submit",async event=>{
  event.preventDefault();
  const formElement=event.target;
  const action=formElement.dataset.action;
  if(!action) return;
  const values=Object.fromEntries(new FormData(formElement));
  const data={...values,action,...Object.fromEntries(Object.entries(formElement.dataset).filter(([key])=>key!=="action"))};
  if ("s0" in values) data.shares=[values.s0,values.s1,values.s2];
  const button=formElement.querySelector("button");
  roles.disabled=true;
  button.disabled=true;
  inform("");
  try {
    const result=await request(data);
    await refresh();
    const updated=result.ref ? document.getElementById("ref-"+result.ref) : null;
    if(updated) updated.open=true;
    const message = {"link":"Telegram link saved.","connect-telegram":"Telegram webhook registered."};
    inform(message[action] ?? `${result.ref} · ${status[result.status]}`);
  } catch(error) { inform(error.message,true); }
  finally { roles.disabled=false; button.disabled=false; }
});
refresh().catch(error=>inform(error.message,true));
