import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
export const tasks = ["XLM", "BTC", "ETH"] as const;
export const prices: Record<string, string> = {
  XLM: "0.2481",
  BTC: "96540.12",
  ETH: "3410.60",
};
export type Stage =
  "open" | "claimed" | "paid" | "submitted" | "completed" | "cancelled";
export type Job = {
  id: string;
  symbol: string;
  reward: number;
  created: number;
  stage: Stage;
  quote?: Quote;
  error?: string;
  receipts: Record<string, string>;
};
export type Quote = { id: string; symbol: string; usd: string; time: number };
export type Action = "post" | "claim" | "submit" | "release" | "cancel";
export interface Rail {
  external?: boolean;
  name: string;
  invoke: (action: Action, job: Job) => Promise<string>;
  purchase: (job: Job) => Promise<{ quote: Quote; receipt: string }>;
}
export function digest(q: Quote) {
  return createHash("sha256").update(JSON.stringify(q)).digest();
}
export function verify(j: Job) {
  const q = j.quote;
  if (
    !q ||
    q.symbol !== j.symbol ||
    q.id !== j.id ||
    q.usd !== prices[j.symbol] ||
    !Number.isSafeInteger(q.time) ||
    q.time < j.created ||
    q.time > Date.now() ||
    Date.now() - q.time > 3600000
  )
    throw Error("Quote failed verification");
}
export class Market {
  db: DatabaseSync;
  rail: Rail;
  busy = false;
  constructor(file: string, rail: Rail) {
    this.rail = rail;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS purchases(id TEXT PRIMARY KEY, response TEXT);
 CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,at INTEGER,job TEXT,actor TEXT,message TEXT,receipt TEXT);
 CREATE TABLE IF NOT EXISTS sales(id TEXT PRIMARY KEY,body TEXT NOT NULL);`);
  }
  jobs(): Job[] {
    return this.db
      .prepare("SELECT body FROM jobs ORDER BY rowid DESC")
      .all()
      .map((r) => JSON.parse(String(r.body)));
  }
  event(j: Job, actor: string, message: string, receipt = "") {
    this.db
      .prepare(
        "INSERT INTO events(at,job,actor,message,receipt) VALUES(?,?,?,?,?)",
      )
      .run(Date.now(), j.id, actor, message, receipt);
  }
  save(j: Job, actor: string, message: string, receipt = "") {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("INSERT OR REPLACE INTO jobs VALUES(?,?)")
        .run(j.id, JSON.stringify(j));
      this.event(j, actor, message, receipt);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  state() {
    const jobs = this.jobs();
    const total = (f: (j: Job) => boolean) =>
      jobs.filter(f).reduce((a, j) => a + j.reward, 0);
    const spent = total((j) => j.created > Date.now() - 86400000);
    const released = total((j) => j.stage === "completed");
    const held = total((j) => !["completed", "cancelled"].includes(j.stage));
    const fees = jobs.filter((j) => j.receipts.data).length;
    return {
      network: this.rail.name,
      jobs,
      spent,
      held,
      released,
      fees,
      events: this.db
        .prepare("SELECT * FROM events ORDER BY seq DESC LIMIT 80")
        .all(),
    };
  }
  async exclusive<T>(fn: () => Promise<T>) {
    if (this.busy) throw Error("Settlement in progress. Try again shortly.");
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }
  async post(symbol: string, amount: string, id = randomUUID() as string) {
    return this.exclusive(async () => {
      if (
        !tasks.includes(symbol as any) ||
        typeof amount !== "string" ||
        !/^\d{1,3}(\.\d{1,2})?$/.test(amount) ||
        Number(amount) < 0.02 ||
        !/^[a-f0-9-]{36}$/.test(id)
      )
        throw Error("Choose a listed asset and a reward of at least 0.02 USDC");
      const reward = Math.round(Number(amount) * 100);
      const { jobs, spent } = this.state();
      const existing = jobs.find((j) => j.id === id);
      if (existing) {
        if (existing.symbol !== symbol || existing.reward !== reward)
          throw Error("Intent ID conflict");
        return existing;
      }
      const j: Job = {
        id,
        symbol,
        reward,
        created: Date.now(),
        stage: "open",
        receipts: {},
      };
      if (spent + reward > 1000) {
        this.event(
          j,
          "Policy",
          "Blocked " + amount + " USDC · rolling 24h limit",
        );
        throw Error("10 USDC rolling limit exceeded");
      }
      j.receipts.post = await this.rail.invoke("post", j);
      this.save(
        j,
        "Requester",
        "Escrow funded · " + amount + " USDC",
        j.receipts.post,
      );
      return j;
    });
  }
  async step(id?: string, command = "advance") {
    return this.exclusive(async () => {
      const expired = (j: Job) => Date.now() >= j.created + 3600000;
      const jobs = this.jobs().reverse();
      const j = jobs.find((j) =>
        id
          ? j.id === id
          : !["completed", "cancelled"].includes(j.stage) &&
            (!j.error || (expired(j) && !j.error.startsWith("Refund failed"))),
      );
      if (!j) {
        if (id) throw Error("Unknown intent");
        return;
      }
      if (["completed", "cancelled"].includes(j.stage))
        throw Error("Intent closed");
      if (command === "cancel" && j.stage !== "open" && !expired(j))
        throw Error("Claimed escrow can only be refunded after expiry");
      delete j.error;
      const move = async (
        action: Action,
        stage: Stage,
        actor: string,
        message: string,
      ) => {
        const receipt = await this.rail.invoke(action, j);
        j.receipts[action] = receipt;
        j.stage = stage;
        this.save(j, actor, message, receipt);
      };
      try {
        if (command === "cancel" || expired(j))
          await move("cancel", "cancelled", "Escrow", "Reward refunded");
        else if (j.stage === "open")
          await move(
            "claim",
            "claimed",
            "Worker",
            "Claimed " + j.symbol + " / USD",
          );
        else if (j.stage === "claimed") {
          const { quote, receipt } = await this.buyOnce(j);
          j.quote = quote;
          j.receipts.data = receipt;
          j.stage = "paid";
          this.save(j, "Data API", "Quote purchased · 0.01 USDC", receipt);
        } else if (j.stage === "paid") {
          verify(j);
          await move(
            "submit",
            "submitted",
            "Worker",
            "Submitted quote · $" + j.quote!.usd,
          );
        } else if (j.stage === "submitted") {
          verify(j);
          await move(
            "release",
            "completed",
            "Requester",
            "Verified and released escrow",
          );
        }
      } catch (e) {
        j.error =
          (expired(j) ? "Refund failed. " : "") +
          (e as Error).message
            .replace(/S[A-Z2-7]{55}/g, "[redacted]")
            .slice(0, 240);
        this.save(j, "System", j.error);
        throw e;
      }
      return j;
    });
  }
  async buyOnce(j: Job): ReturnType<Rail["purchase"]> {
    if (!this.rail.external) return this.rail.purchase(j);
    const prior = this.db
      .prepare("SELECT response FROM purchases WHERE id=?")
      .get(j.id);
    if (prior) {
      if (!prior.response)
        throw Error(
          "Payment unresolved. Check worker history before clearing this purchase.",
        );
      return JSON.parse(String(prior.response));
    }
    this.db.prepare("INSERT INTO purchases(id) VALUES(?)").run(j.id);
    const result = await this.rail.purchase(j);
    this.db
      .prepare("UPDATE purchases SET response=? WHERE id=?")
      .run(JSON.stringify(result), j.id);
    return result;
  }
}
