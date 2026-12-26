// The real database rules from the app's repository, on a local in-process Postgres.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { CloudError, OfflineError, type Call } from "../src/lib/school.ts";

const folder = process.env.SCHOOL_CLOUD_TESTS ?? resolve(import.meta.dirname, "../../doline-school/supabase/tests");
export const { start, call } = await import(pathToFileURL(resolve(folder, "local.mjs")).href);

export type User = { sub: string; is_anonymous: boolean };
export type Line = { online: boolean; loseAnswers: number };

export const callAs = (db: unknown, user: User, line: Line = { online: true, loseAnswers: 0 }): Call => async (name, args) => {
  if (!line.online) throw new OfflineError();
  try {
    const answer = await call(db, user, name, args);
    if (name === "push_rows" && line.loseAnswers > 0) { line.loseAnswers--; throw new OfflineError(); }
    return answer;
  } catch (e) {
    if (e instanceof OfflineError) throw e;
    throw new CloudError((e as { code?: string }).code ?? null, (e as Error).message);
  }
};
