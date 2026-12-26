/** A PIN hash the phone and computer apps can check: "rounds:salt:hash", PBKDF2 with SHA-256. */
export async function hashPin(pin: string, salt = crypto.randomUUID().replaceAll("-", ""), rounds = 120_000): Promise<string> {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text.encode(salt), iterations: rounds }, key, 256);
  return `${rounds}:${salt}:` + [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function pinMatches(pin: string, stored: string): Promise<boolean> {
  const [rounds, salt] = stored.split(":");
  return !!salt && (await hashPin(pin, salt, +rounds)) === stored;
}
