export const salespeople = ["richard", "anastasia", "jean-claude"];
export const staff = {
  richard: "Richard Darling",
  anastasia: "Anastasia Ferrari",
  "jean-claude": "Jean-Claude Bērziņš",
  kevin: "Kevin von Whatever",
  svetlana: "Svetlana de Monte Carlo",
};
export const projects = { A: "Respectable Relatives", B: "Drunk University Friends", overhead: "Company overhead" };
export const categories = ["Materials", "Travel", "Other"];
export const status = {
  pending: "Pending approval", approved: "Approved", awaiting: "Awaiting allocation",
  allocated: "Allocated",
};

export class InputError extends Error {
  constructor(message, code = 400) { super(message); this.code = code; }
}

export function reference(value) {
  const ref = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(ref)) {
    throw new InputError("Enter a reference of 2–40 letters, numbers, underscores or hyphens.");
  }
  return ref;
}

function required(value, label) {
  const result = String(value ?? "").trim();
  if (!result || result.length > 500) throw new InputError(`Enter ${label} (1–500 characters).`);
  return result;
}

function hundredths(value, label, max) {
  const decimal = String(value ?? "").trim();
  if (!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(decimal)) {
    throw new InputError(`Enter ${label} as a number with up to two decimal places.`);
  }
  const [whole, fraction = ""] = decimal.split(/[.,]/);
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (result > max) throw new InputError(`${label} is above the allowed maximum.`);
  return result;
}

export function split(values) {
  if (!Array.isArray(values) || values.length !== 3) throw new InputError("Enter all three proposed percentages.");
  const parts = values.map(value => hundredths(value, "a commission percentage", 10_000));
  if (parts.reduce((sum, value) => sum + value, 0) !== 10_000) {
    throw new InputError("Commission percentages must add up to 100%.");
  }
  return parts;
}

export function commission(amountCents, shares) {
  const pool = Math.floor((amountCents + 5) / 10);
  const parts = shares.map(share => Math.floor((pool * share + 5_000) / 10_000));
  const firstLargest = shares.indexOf(Math.max(...shares));
  parts[firstLargest] += pool - parts.reduce((sum, value) => sum + value, 0);
  return { pool, parts };
}

function allocation(value, allowed) {
  if (!allowed.includes(value)) throw new InputError("Select a valid project or allocation.");
  return value;
}

export function submission(actor, input, source = "web", chatId = null) {
  const sale = input.kind === "sale";
  if (!sale && input.kind !== "expense") throw new InputError("Select a transaction type.");
  if (sale ? !salespeople.includes(actor) : actor !== "kevin") {
    throw new InputError("This role cannot submit that transaction type.", 403);
  }
  const amount = hundredths(input.amount, "an amount in euros", 999_999_999);
  if (!amount) throw new InputError("Amount must be greater than zero.");
  const proposal = allocation(input.project, sale ? ["A", "B"] : ["A", "B", "overhead"]);
  const record = {
    ref: reference(input.ref), kind: input.kind, submitted_by: actor, source,
    origin_chat: source === "telegram" ? String(chatId) : null,
    description: required(input.description, "a description"), amount,
    proposed_project: proposal, final_project: null, status: sale ? "pending" : "awaiting",
  };
  if (sale) return { ...record, customer: required(input.customer, "a customer"), proposed_split: split(input.shares) };
  if (!categories.includes(input.category)) throw new InputError("Select Materials, Travel or Other.");
  return {
    ...record, category: input.category,
    ...(proposal === "overhead" ? { final_project: "overhead", status: "allocated" } : {}),
  };
}

export function decision(actor, record, input, linkedChat = null) {
  if (actor !== "svetlana") throw new InputError("Only Svetlana can approve or allocate transactions.", 403);
  if (!record) throw new InputError("Transaction not found.", 404);
  if (!["pending", "awaiting"].includes(record.status)) return null;
  const chat = record.origin_chat ?? linkedChat;
  const shared = { decided_at: new Date().toISOString(), decided_by: actor, notify_chat: chat,
    notify_state: chat ? "pending" : "no_recipient", sheets_state: "pending" };
  if (record.kind === "sale") {
    const final = input.shares === undefined ? record.proposed_split : split(input.shares);
    const earned = commission(record.amount, final);
    return { ...shared, status: "approved", final_project: record.proposed_project,
      approved_split: final, commission_pool: earned.pool, commissions: earned.parts };
  }
  return { ...shared, status: "allocated", final_project: allocation(input.project, ["A", "B", "overhead"]) };
}

export function calculate(records) {
  const items = Object.fromEntries(["A", "B"].map(key => [key, { revenue:0, commission:0, expenses:0, result:0 }]));
  const earned = [0,0,0];
  let overhead = 0, unallocated = 0, pendingSales = 0;
  for (const record of records) {
    if (record.kind === "sale") {
      if (record.status !== "approved") { pendingSales += record.amount; continue; }
      const project = items[record.final_project];
      project.revenue += record.amount;
      project.commission += record.commission_pool;
      record.commissions.forEach((value, i) => { earned[i] += value; });
      continue;
    }
    if (!record.final_project) unallocated += record.amount;
    else if (record.final_project === "overhead") overhead += record.amount;
    else items[record.final_project].expenses += record.amount;
  }
  for (const p of Object.values(items)) p.result = p.revenue - p.commission - p.expenses;
  const company = {
    revenue: items.A.revenue + items.B.revenue, commission: items.A.commission + items.B.commission,
    expenses: items.A.expenses + items.B.expenses + overhead + unallocated,
    result: items.A.result + items.B.result - overhead - unallocated,
  };
  return { projects:items, company, earned, overhead, unallocated, pendingSales };
}

export const euro = cents => (cents / 100).toLocaleString("en-IE", { style:"currency", currency:"EUR" });

export function approvalMessage(record) {
  if (record.kind === "expense") {
    const changed = record.proposed_project !== record.final_project;
    return `Expense ${record.ref} — allocation ${changed ? "changed" : "confirmed"}. ${euro(record.amount)}. ${record.description}\n` +
      `Proposed: ${projects[record.proposed_project]}. Approved: ${projects[record.final_project]}.`;
  }
  const changed = record.approved_split.some((share, i) => share !== record.proposed_split[i]);
  const lines = record.approved_split.map((share, i) => {
    const proposed = record.proposed_split[i] / 100;
    const final = share / 100;
    return `${staff[salespeople[i]]}: ${proposed === final ? "" : `${proposed}% → `}${final}% (${euro(record.commissions[i])})`;
  });
  return `Sale ${record.ref} approved — split ${changed ? "changed" : "unchanged"}. Sale ${euro(record.amount)}; total commission ${euro(record.commission_pool)}.\n${lines.join("\n")}`;
}
