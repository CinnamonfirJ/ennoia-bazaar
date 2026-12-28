import { randomUUID, createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
export const shops =
  "Harbor Games|North Arcade|Pixel Point|Game Loft|Blue Console|Orbit Electronics|Metro Play|Button House|Game Central|Vista Tech|Level One|Arcade Supply|Power Play|Quick Cart|Retro Lab|Console Corner|Sunrise Games|Nova Tech|Player Two|Cloud Store".split(
    "|",
  );
export const catalog = shops.map(
  (_, i) => String(420 + ((i * 17) % 83)) + ".99",
);
type Check = { index: number; value: string };
type Batch = {
  id: string;
  title: string;
  rows: string[];
  checks: Check[];
  kind: string;
  mode: string;
  reward: number;
  created: number;
  deadline: number;
  status: string;
  salt: string;
  commitment: string;
  answers?: string[];
  lock?: string;
  score?: number;
  fee?: string;
  log: { at: number; text: string }[];
};
const seal = (...data: unknown[]) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
function validate(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg);
}
function clean(x: unknown, max = 180) {
  validate(
    typeof x === "string" && x.trim() && x.length <= max,
    "Enter a nonempty value up to " + max + " characters.",
  );
  return x.trim();
}
function norm(x: string, kind: string) {
  const v = clean(x);
  if (kind === "category") return v.toLowerCase();
  validate(
    /^-?\d{1,13}(\.\d{1,8})?$/.test(v),
    "Use decimal numbers without currency symbols.",
  );
  return v
    .replace(/^(-?)0+(?=\d)/, "$1")
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
    .replace(/^-0$/, "0");
}
function record(b: Batch, status: string, text: string) {
  b.status = status;
  b.log.push({ at: Date.now(), text });
}
function publicJob(b: Batch) {
  const { checks, salt, answers, ...view } = b;
  return {
    ...view,
    count: checks.length,
    answers: b.status === "Paid" ? answers : undefined,
  };
}
export class Batches {
  db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(
      "CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, body TEXT NOT NULL)",
    );
  }
  all(): Batch[] {
    return this.db
      .prepare("SELECT body FROM batches ORDER BY rowid DESC")
      .all()
      .map((x) => JSON.parse(String(x.body)));
  }
  save(b: Batch) {
    this.db
      .prepare(
        "INSERT INTO batches VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
      )
      .run(b.id, JSON.stringify(b));
    return publicJob(b);
  }
  state() {
    const jobs = this.all().map(publicJob);
    const spent = jobs
      .filter((j) => j.created > Date.now() - 86400000)
      .reduce((s, j) => s + j.reward, 0);
    return { jobs, available: 1000 - spent, shops };
  }
  post(
    data: Pick<Batch, "title" | "rows" | "checks" | "kind" | "mode"> & {
      reward: string;
    },
  ) {
    const { kind, mode } = data;
    validate(
      ["number", "category"].includes(kind) &&
        ["manual", "honest", "lazy", "sum"].includes(mode),
      "Invalid job type",
    );
    const title = clean(data.title, 300);
    validate(
      Array.isArray(data.rows) &&
        data.rows.length >= 2 &&
        data.rows.length <= 200,
      "Paste 2 to 200 rows.",
    );
    const rows = data.rows.map((x) => clean(x, 400));
    validate(
      Array.isArray(data.checks) &&
        data.checks.length &&
        data.checks.length < rows.length,
      "Mark at least one check and leave one unknown row.",
    );
    const seen = new Set<number>();
    const checks = data.checks.map(({ index, value }) => {
      validate(
        Number.isInteger(index) &&
          index >= 0 &&
          index < rows.length &&
          !seen.has(index),
        "Check each row only once.",
      );
      seen.add(index);
      return { index, value: norm(value, kind) };
    });
    if (mode === "honest" || mode === "lazy")
      validate(
        kind === "number" && JSON.stringify(rows) === JSON.stringify(shops),
        "Sample workers only handle the sample stores.",
      );
    if (mode === "sum")
      validate(
        kind === "number" &&
          rows.every((r) => /^\d{1,8}(\s*,\s*\d{1,8}){1,49}$/.test(r)),
        "Enter 2–50 whole numbers per row, separated by commas.",
      );
    validate(
      typeof data.reward === "string" &&
        /^\d{1,3}(\.\d{1,2})?$/.test(data.reward),
      "Use up to two decimal places.",
    );
    const reward = Math.round(Number(data.reward) * 100);
    validate(
      reward >= 2 && reward <= this.state().available,
      "Reward must be at least 0.02 USDC and within the remaining daily budget.",
    );
    const id = randomUUID(),
      salt = randomBytes(32).toString("hex"),
      created = Date.now();
    const b: Batch = {
      id,
      title,
      rows,
      kind,
      mode,
      reward,
      checks,
      created,
      salt,
      deadline: created + 3600000,
      status: "Open",
      log: [],
      commitment: seal(id, title, rows, kind, reward, checks, salt),
    };
    record(b, "Open", "Reward held · checks sealed");
    return this.save(b);
  }
  action(id: string, action: string, answers?: string[], fee?: string) {
    const b = this.all().find((x) => x.id === id);
    validate(b, "Job not found");
    const now = Date.now();
    if (action === "cancel" && b.status === "Open")
      record(b, "Refunded", "Cancelled before claim · reward returned");
    else if (
      ["Open", "Claimed", "Failed"].includes(b.status) &&
      now >= b.deadline
    )
      record(b, "Refunded", "Deadline reached · reward returned");
    else if (action === "claim" && b.status === "Open")
      record(b, "Claimed", "Worker accepted all " + b.rows.length + " rows");
    else if (action === "submit" && b.status === "Claimed") {
      validate(
        Array.isArray(answers) && answers.length === b.rows.length,
        "Submit exactly one answer per row.",
      );
      b.answers = answers.map((x) =>
        b.kind === "category" ? clean(x) : norm(x, b.kind),
      );
      b.lock = seal(id, b.answers, b.salt);
      b.fee = fee;
      b.deadline = now + 30000;
      record(
        b,
        "Locked",
        fee
          ? "Sample data purchased · 0.01 USDC · answers locked"
          : "Worker locked all answers",
      );
    } else if (action === "settle" && b.status === "Locked") {
      validate(
        b.lock === seal(id, b.answers, b.salt),
        "Answer commitment changed",
      );
      if (now >= b.deadline)
        record(b, "Paid", "Reveal timed out · worker paid");
      else {
        validate(
          b.commitment ===
            seal(id, b.title, b.rows, b.kind, b.reward, b.checks, b.salt),
          "Check commitment changed",
        );
        b.score = b.checks.filter(
          (c) => c.value === norm(b.answers![c.index], b.kind),
        ).length;
        const pass = b.score === b.checks.length;
        b.deadline = now + 5000;
        record(
          b,
          pass ? "Paid" : "Failed",
          b.score +
            " of " +
            b.checks.length +
            " checks passed · " +
            (pass ? "reward released" : "refund pending"),
        );
      }
    } else throw Error("This action is unavailable.");
    return this.save(b);
  }
  async tick(
    buy: (id: string) => Promise<{ answers: string[]; receipt: string }>,
  ) {
    for (const b of this.all()) {
      if (["Paid", "Refunded"].includes(b.status)) continue;
      if (b.status === "Locked" || Date.now() >= b.deadline) {
        this.action(b.id, "settle");
        continue;
      }
      if (b.mode === "manual" || b.status === "Failed") continue;
      if (b.status === "Open") {
        this.action(b.id, "claim");
        continue;
      }
      if (b.mode === "honest") {
        const data = await buy(b.id);
        this.action(b.id, "submit", data.answers, data.receipt);
      } else
        this.action(
          b.id,
          "submit",
          b.rows.map((r) =>
            b.mode === "sum"
              ? String(r.split(",").reduce((s, n) => s + Number(n), 0))
              : "399",
          ),
        );
    }
  }
}
