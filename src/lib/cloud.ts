import { AuthError, createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { CloudError, OfflineError, type Call } from "./school.ts";

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "http://localhost",
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "missing",
  { auth: { detectSessionInUrl: false } },
);

export const call: Call = async (name, args) => {
  const { data, error, status } = await supabase.rpc(name, args);
  if (!error) return data;
  if (status === 0 || status >= 502) throw new OfflineError();
  // The database's own messages (codes DS...) are written for people; others are not.
  if (error.code?.startsWith("DS")) throw new CloudError(error.code, error.message);
  console.error(name, error);
  throw new CloudError(error.code ?? null, "The server could not do that. Try again shortly.");
};

async function auth(work: Promise<{ error: AuthError | null }>) {
  const { error } = await work;
  if (!error) return;
  if (isAuthRetryableFetchError(error)) throw new OfflineError();
  const messages: Record<string, string> = {
    otp_expired: "That code is wrong or has expired. Check it, or send a new one.",
    over_email_send_rate_limit: "Too many tries. Wait a minute, then try again.",
    over_request_rate_limit: "Too many tries. Wait a minute, then try again.",
    email_address_invalid: "That does not look like an email address.",
    anonymous_provider_disabled: "Joining with a code is not switched on yet.",
  };
  throw new CloudError(error.code ?? null, messages[error.code ?? ""] ?? error.message);
}

export const sendCode = (email: string) => auth(supabase.auth.signInWithOtp({ email }));
export const confirmCode = (email: string, token: string) => auth(supabase.auth.verifyOtp({ email, token, type: "email" }));
export const joinWithoutEmail = () => auth(supabase.auth.signInAnonymously());
/** This browser only: anything wider would sign the person out on their other devices too. */
export const signOut = () => supabase.auth.signOut({ scope: "local" });
