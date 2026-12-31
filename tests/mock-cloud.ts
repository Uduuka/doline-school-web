// The site against a stand-in for the cloud: the real database rules in memory, with a made-up
// school. Nothing leaves this computer. `npm run mock`, then sign in as head@school.test, code 123456.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { call as invoke, callAs, start } from "./cloud.ts";
import { hashPin } from "../src/lib/pin.ts";
import { newId, SchoolStore } from "../src/lib/school.ts";

const PORT = 3028, SITE = 3027;
const db = await start();
type Person = { id: string; email: string; is_anonymous: boolean };
const people = new Map<string, Person>();
const byEmail = (email: string) => {
  const found = [...people.values()].find((p) => p.email === email);
  if (found) return found;
  const p = { id: randomUUID(), email, is_anonymous: !email };
  people.set(p.id, p);
  return p;
};
const base64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const session = (p: Person) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const access_token = `${base64({ alg: "HS256", typ: "JWT" })}.${base64({ sub: p.id, exp, is_anonymous: p.is_anonymous, role: "authenticated" })}.x`;
  return { access_token, refresh_token: p.id, token_type: "bearer", expires_in: 3600, expires_at: exp, user: { ...p, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "" } };
};

// The made-up school.
const head = byEmail("head@school.test"), cloud = callAs(db, { sub: head.id, is_anonymous: false }), id = randomUUID();
await cloud("create_school", { p_school: id, p_name: "Kira Hill Primary School", p_staff: { id: newId(), name: "Grace Nankya", phone: "0772000001", role: "HEADTEACHER", pinHash: await hashPin("4321"), active: true, updatedAt: Date.now(), deleted: false } });
const s = new SchoolStore(id, cloud, { getItem: () => null, setItem: () => {} });
const year = +s.today().slice(0, 4);
await s.sendSetup({ name: "Kira Hill Primary School", phone: "0414000000", address: "Kira, Wakiso", sections: ["NURSERY", "LOWER_PRIMARY", "UPPER_PRIMARY"], year, number: 3, startDate: `${year}-09-01`, endDate: `${year}-12-31` });
const names = ["Okello James", "Auma Sarah", "Mukasa Peter", "Nakato Faith", "Byaruhanga John", "Achieng Mercy", "Ssempijja Paul", "Namatovu Joan"];
const pupils = [];
for (const [i, name] of names.entries()) {
  const [lastName, firstName] = name.split(" "), c = s.classes.find((x) => x.level === (i < 5 ? "P5" : i < 7 ? "P2" : "BABY"))!;
  pupils.push(await s.saveStudent({
    id: newId(), admissionNo: s.suggestAdmissionNo(), firstName, lastName, gender: i % 2 ? "FEMALE" : "MALE", dateOfBirth: "2016-04-12", classId: c.id,
    residence: i % 3 ? "DAY" : "BOARDING", lin: "", status: "ACTIVE", guardianName: `${lastName} Parent`, guardianPhone: `07720000${10 + i}`, guardianRelation: "Mother",
    notes: "", admittedOn: s.today(), consentAt: 0, updatedAt: 0, deleted: false,
  }, true));
}
const p5 = s.classes.find((c) => c.level === "P5")!, five = pupils.slice(0, 5);
// The last pupil missed one paper in each set.
for (const [k, set] of s.assessmentsIn(s.term.id).entries()) for (const [n, subject] of s.subjectsIn("UPPER_PRIMARY").entries()) {
  await s.saveMarks(set.id, p5.id, subject.id, Object.fromEntries(five.slice(0, n === 3 ? 4 : 5).map((p, i) => [p.id, 84 + k * 5 - i * 9 - n * 3])));
}
// Baby class has one set only, as a school just starting would.
const baby = s.classes.find((c) => c.level === "BABY")!;
for (const [n, subject] of s.subjectsIn("NURSERY").entries()) await s.saveMarks(s.assessmentsIn(s.term.id).at(-1)!.id, baby.id, subject.id, { [pupils[7].id]: 90 - n });
await s.addFee(newId(), s.term.id, "Tuition", 350_000, [], null);
await s.addFee(newId(), s.term.id, "Boarding", 400_000, [], "BOARDING");
await s.addFee(newId(), s.term.id, "Development", 50_000, [], null, "YEAR");

const errors: Record<string, number> = { DS001: 400, DS002: 400, DS003: 400 };
createServer(async (req, res) => {
  const send = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
  res.setHeader("access-control-allow-origin", "*"); res.setHeader("access-control-allow-headers", "*, authorization"); res.setHeader("access-control-allow-methods", "*");
  if (req.method === "OPTIONS") return send(200, {});
  let text = "";
  for await (const part of req) text += part;
  const body = text ? JSON.parse(text) : {}, url = new URL(req.url!, "http://x"), path = url.pathname;
  const claims = (() => { try { return JSON.parse(Buffer.from(req.headers.authorization!.split(".")[1], "base64url").toString()); } catch { return null; } })();
  if (path === "/auth/v1/otp") return send(200, {});
  if (path === "/auth/v1/verify") return body.token === "123456" ? send(200, session(byEmail(body.email))) : send(403, { code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" });
  if (path === "/auth/v1/signup") { const p = { id: randomUUID(), email: "", is_anonymous: true }; people.set(p.id, p); return send(200, session(p)); }
  if (path === "/auth/v1/token") return people.has(body.refresh_token) ? send(200, session(people.get(body.refresh_token)!)) : send(400, { error_code: "refresh_token_not_found", msg: "Not found" });
  if (path === "/auth/v1/logout") { console.log("logout scope:", url.searchParams.get("scope")); return send(204, undefined); }
  if (path.startsWith("/rest/v1/rpc/")) {
    try { return send(200, await invoke(db, claims?.sub ? claims : null, path.slice(13), body)); } catch (e) {
      const { code = "", message } = e as { code?: string; message: string };
      return send(errors[code] ?? 500, { code, message, details: null, hint: null });
    }
  }
  send(404, {});
}).listen(PORT, "127.0.0.1");

spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(SITE)], {
  stdio: "inherit", env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${PORT}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "mock" },
}).on("exit", (code) => process.exit(code ?? 0));
