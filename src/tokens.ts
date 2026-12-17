// Guests manage their booking with a link that carries a token.
// The token is an HMAC of the booking id with a secret, so reminder emails can
// rebuild the link, while the database only stores a SHA-256 hash of it.

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function tokenFor(secret: string, bookingId: string): Promise<string> {
  if (!secret || secret.length < 32) throw new Error("TOKEN_SECRET must be set (32+ chars)");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`manage:${bookingId}`));
  return b64url(new Uint8Array(sig));
}

export async function hashToken(token: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function isTokenShape(s: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(s);
}

export function newId(): string {
  return crypto.randomUUID();
}
