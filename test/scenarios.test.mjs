import assert from "node:assert/strict";
import test from "node:test";
import { application } from "../lib/application.mjs";
import { approvalMessage, calculate, commission, InputError, split } from "../public/finance.mjs";
import { mirrorRow } from "../lib/delivery.mjs";

function harness() {
  const saved = new Map(), links = new Map(), mirror = new Map(), messages = [];
  const faulty = { sheets:false, notify:false };
  const clone = obj => structuredClone(obj);
  const store = {
    record: async ref => clone(saved.get(ref) ?? null),
    records: async actor => clone([...saved.values()].filter(r=>actor==="svetlana"||r.submitted_by===actor)),
    create: async row => {
      if (saved.has(row.ref)) {
        const old = saved.get(row.ref);
        if (row.telegram_update && row.telegram_update===old.telegram_update) return clone(old);
        throw new InputError("Duplicate reference",409);
      }
      const sheetRow = 2+[...saved.values()].filter(old=>old.kind===row.kind).length;
      const stored = {sheet_row:sheetRow,submitted_at:new Date().toISOString(), version:1,
        commission_pool:0,commissions:[0,0,0],sheets_state:"pending",notify_state:"not_required",...row};
      saved.set(row.ref,stored);
      return clone(stored);
    },
    approve: async (old,patch) => {
      const row = saved.get(old.ref);
      if (row.version===old.version && row.status===old.status) Object.assign(row,patch,{version:row.version+1});
      return clone(row);
    },
    claim: async (ref,channel) => {
      const row = saved.get(ref);
      if (!["pending","failed"].includes(row?.[channel+"_state"]) || row[channel+"_claim"]) return null;
      row[channel+"_claim"]="test-lease";
      return {row:clone(row),token:"test-lease"};
    },
    finish: async (record,channel,token,failure) => {
      const row = saved.get(record.ref);
      if (row[channel+"_claim"]!==token) return false;
      row[channel+"_claim"]=null;
      if (record.version!==row.version) return true;
      row[channel+"_state"]=failure?"failed":"sent";
      row[channel+"_error"]=failure;
      return false;
    },
    employeeChat: async employee => [...links.values()].find(x=>x.employee===employee)?.chat_id ?? null,
    telegramUser: async id => links.get(id),
    rememberTelegram: async (id,chat) => links.set(id,{...links.get(id),user_id:id,chat_id:chat}),
    link: async (id,employee) => Object.assign(links.get(id),{employee}),
    links: async () => [...links.values()].filter(item=>item.employee),
  };
  const services = {
    sync: async row => {
      if (faulty.sheets) throw new Error("test transport interruption");
      const data=mirrorRow(row);
      mirror.set(data.tab+"/"+row.sheet_row,data.values);
    },
    telegram: async (chat,text) => {
      if (faulty.notify) throw new Error("test notification transport interruption");
      messages.push({chat,text});
    },
  };
  return {app:application(store,services),store,saved,mirror,messages,faulty};
}

const sale = (ref,customer,project,description,amount,shares) => ({kind:"sale",ref,customer,project,description,amount,shares});
const cost = (ref,description,category,amount,project) => ({kind:"expense",ref,description,category,amount,project});
const totals = store => store.records("svetlana").then(calculate);
const expectedProject = (revenue,commission,expenses,result) => ({revenue,commission,expenses,result});

test("two case scenarios, permissions, submission channel, sync and notification retries",async()=>{
  const {app,store,saved,mirror,messages,faulty}=harness();
  let updateId=0;
  const telegram = (text,id=111,chat=701) => app.receive({
    update_id:++updateId,message:{from:{id},chat:{id:chat,type:"private"},text},
  });
  await telegram("/sale S00 | U | A | U | 100 | 100 / 0 / 0");
  assert.match(messages.at(-1).text,/not linked/);
  assert.equal(saved.size,0);
  await telegram("/start");
  await assert.rejects(app.link("richard",{userId:111,employee:"richard"}),{code:403});
  await app.link("svetlana",{userId:111,employee:"richard"});
  await telegram("/sale S01 | Olivia Rose | A | One proud uncle and an emotional grandmother | 1000 | 50/30/20");
  assert.match(messages.at(-1).text,/Saved S01, €1,000.00.*Pending approval/);
  assert.equal(saved.get("S01").source,"telegram");
  assert.equal(saved.get("S01").origin_chat,"701");
  assert.deepEqual(mirror.get("Sales/2").slice(10,16),["","","",0,0,0]);
  await app.link("svetlana",{userId:111,employee:"kevin"});
  await telegram("/expense E01 | Rented suit and fake pearl necklace | Materials | 120 | A");
  assert.match(messages.at(-1).text,/Saved E01, €120.00.*Awaiting allocation/);
  await app.add("anastasia",sale("S02","Daniel King","B","University friends and dancing",2000,[0,50,50]));
  await app.add("kevin",cost("E02","Taxi for grandmother","Travel",80,"B"));
  await app.add("kevin",cost("E03","Website subscription","Other",100,"overhead"));
  const before=await totals(store);
  assert.equal(before.company.result,-30000);
  assert.equal(before.company.revenue,0);
  assert.equal(before.company.commission,0);
  assert.equal(before.projects.A.result,0);
  assert.equal(before.projects.B.result,0);
  assert.deepEqual((await app.view("richard")).records.map(x=>x.ref),["S01"]);
  await app.decide("svetlana",{ref:"S01"});
  assert.equal(saved.get("S01").submitted_by,"richard");
  assert.equal(messages.at(-1).chat,"701");
  assert.equal(saved.get("S01").notify_state,"sent");
  await app.decide("svetlana",{ref:"S02",shares:[20,40,40]});
  assert.equal(saved.get("S02").notify_state,"no_recipient");
  await app.decide("svetlana",{ref:"E01",project:"A"});
  assert.equal(messages.at(-1).chat,"701");
  await app.decide("svetlana",{ref:"E02",project:"A"});
  assert.deepEqual(mirror.get("Sales/3").slice(7,16),[0,50,50,20,40,40,40,80,80]);
  assert.deepEqual(mirror.get("Expenses/3").slice(6,9),["Drunk University Friends","Respectable Relatives","Allocated"]);
  const t1 = await totals(store);
  assert.deepEqual(t1.projects.A,expectedProject(100000,10000,20000,70000));
  assert.deepEqual(t1.projects.B,expectedProject(200000,20000,0,180000));
  assert.equal(t1.company.result,240000);
  assert.deepEqual(t1.earned,[9000,11000,10000]);

  await app.add("jean-claude",sale("S03","Emma Stonebridge","A","Premium relatives",1500,[40,40,20]));
  await app.add("richard",sale("S04","Lucas Green","B","Small group of university friends",800,[25,25,50]));
  await app.add("richard",sale("S05","Mia Brooks","B","Extra guests and speech",600,[100,0,0]));
  await app.add("kevin",cost("E04","Replacement costumes","Materials",250,"B"));
  await app.add("kevin",cost("E05","Minibus for university friends","Travel",90,"A"));
  await app.add("kevin",cost("E06","Telephone subscription","Other",60,"overhead"));
  faulty.sheets=true;
  await app.add("kevin",cost("E07","Emergency replacement clothing","Materials",140,"A"));
  assert.equal(saved.get("E07").sheets_state,"failed");
  assert.equal(mirror.get("Expenses/8"),undefined);
  const beforeRetry=await totals(store);
  faulty.sheets=false;
  await app.retry("svetlana",{ref:"E07",channel:"sheets"});
  await app.retry("svetlana",{ref:"E07",channel:"sheets"});
  assert.equal(mirror.get("Expenses/8")[0],"E07");
  assert.deepEqual(await totals(store),beforeRetry);
  await app.link("svetlana",{userId:111,employee:"jean-claude"});
  await app.decide("svetlana",{ref:"S03",shares:[20,30,50]});
  assert.match(messages.at(-1).text,/S03.*split changed.*€150.00/s);
  assert.match(messages.at(-1).text,/Jean-Claude.*50% \(€75.00\)/);
  await app.decide("svetlana",{ref:"S04"});
  await app.link("svetlana",{userId:111,employee:"kevin"});
  await app.decide("svetlana",{ref:"E04",project:"B"});
  faulty.notify=true;
  await app.decide("svetlana",{ref:"E05",project:"B"});
  assert.equal(saved.get("E05").notify_state,"failed");
  assert.equal(saved.get("E05").final_project,"B");
  faulty.notify=false;
  await app.retry("svetlana",{ref:"E05",channel:"notify"});
  assert.match(messages.at(-1).text,/E05.*allocation changed.*€90.00/s);
  assert.equal(saved.get("E05").notify_state,"sent");
  assert.equal(saved.get("E07").notify_state,"not_required");
  assert.equal(saved.get("S05").notify_state,"not_required");
  const t2=await totals(store);
  assert.deepEqual(t2.projects.A,expectedProject(250000,25000,20000,205000));
  assert.deepEqual(t2.projects.B,expectedProject(280000,28000,34000,218000));
  assert.deepEqual(t2.company,expectedProject(530000,53000,84000,393000));
  assert.deepEqual(t2.earned,[14000,17500,21500]);
  assert.equal(t2.pendingSales,60000);
  assert.equal(t2.unallocated,14000);
  assert.equal(t2.overhead,16000);

  await assert.rejects(app.add("richard",sale("S06","Test","B","Invalid split",100,[60,30,20])),{code:400});
  await assert.rejects(app.decide("richard",{ref:"S05",shares:[100,0,0]}),{code:403});
  await assert.rejects(app.add("kevin",sale("S06","Test","A","Not allowed",100,[100,0,0])),{code:403});
  await assert.rejects(app.add("kevin",cost("E08","Bad amount","Other",0,"A")),{code:400});
  await assert.rejects(app.add("kevin",cost("E08","Missing amount","Other",undefined,"A")),{code:400});
  await app.decide("svetlana",{ref:"S01",shares:[100,0,0]});
  await assert.rejects(app.add("kevin",cost("S01","Duplicate across tabs","Other",1,"A")),{code:409});
  assert.deepEqual(await totals(store),t2);
  assert.equal(mirror.size,12);
});

test("commission cent residue goes to largest share in staff order",()=>{
  assert.deepEqual(commission(15,split([50,50,0])),{pool:2,parts:[1,1,0]});
  assert.deepEqual(commission(5,split([50,50,0])),{pool:1,parts:[0,1,0]});
  assert.deepEqual(commission(15,split([0,40,60])),{pool:2,parts:[0,1,1]});
  assert.throws(()=>split([undefined,50,50]),/commission percentage/);
  assert.match(approvalMessage({kind:"expense",ref:"E10",amount:101,description:"Trip",proposed_project:"B",final_project:"A"}),/€1.01/);
});
