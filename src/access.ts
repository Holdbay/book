import type { Env } from "./db";

// Cloudflare Access sits in front of /admin and handles the login.
// The Worker still checks the signed token Access adds to each request,
// so the admin stays locked even if someone reaches the Worker another way.

interface Jwk extends JsonWebKey {
  kid: string;
}

let keyCache: { at: number; keys: Jwk[] } | null = null;

async function accessKeys(team: string, fresh = false): Promise<Jwk[]> {
  if (!fresh && keyCache && Date.now() - keyCache.at < 3_600_000) return keyCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs: ${res.status}`);
  const body = (await res.json()) as { keys: Jwk[] };
  keyCache = { at: Date.now(), keys: body.keys };
  return body.keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export interface AdminIdentity {
  email: string;
}

export async function verifyAdmin(req: Request, env: Env): Promise<AdminIdentity | null> {
  const host = new URL(req.url).hostname;
  // Local development only: wrangler dev has no Access in front of it.
  if (env.DEV_ADMIN === "1" && (host === "localhost" || host === "127.0.0.1")) return { email: "dev@localhost" };

  const team = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  if (!team || !aud) return null;

  const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!jwt) return null;
  const [h, p, s] = jwt.split(".");
  if (!h || !p || !s) return null;

  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h))) as { alg: string; kid: string };
    if (header.alg !== "RS256") return null;
    // Access rotates its keys; on an unknown key id, fetch the list once more.
    let jwk = (await accessKeys(team)).find((k) => k.kid === header.kid);
    if (!jwk && keyCache && Date.now() - keyCache.at > 60_000) jwk = (await accessKeys(team, true)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(p))) as {
      aud: string | string[];
      iss: string;
      exp: number;
      nbf?: number;
      email?: string;
    };
    const now = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(aud)) return null;
    if (claims.iss !== `https://${team}`) return null;
    if (claims.exp < now || (claims.nbf && claims.nbf > now + 60)) return null;
    return { email: claims.email ?? "unknown" };
  } catch {
    return null;
  }
}
