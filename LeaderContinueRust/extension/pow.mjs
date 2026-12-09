// Local proof-of-work calculator, compatible with an already-issued computation challenge.
// This does not bypass Turnstile, sign-in, or other server-side authorization.
export const PROFILE_PREFIX = "gAAAAAB";
export const PROFILE_SUFFIX = "~S";
export const PROFILE_LENGTH = 25;

export function hashUtf16(input) {
  let n = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    n = Math.imul((n ^ input.charCodeAt(i)) >>> 0, 0x1000193) >>> 0;
  }
  n ^= n >>> 16;
  n = Math.imul(n, 0x85ebca6b) >>> 0;
  n ^= n >>> 13;
  n = Math.imul(n, 0xc2b2ae35) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0).toString(16).padStart(8, "0");
}

export function parseProofProfile(token) {
  if (typeof token !== "string" ||
    !token.startsWith(PROFILE_PREFIX) || !token.endsWith(PROFILE_SUFFIX) ||
    token.length > 32768) return null;
  try {
    const raw = atob(token.slice(PROFILE_PREFIX.length, -PROFILE_SUFFIX.length));
    const value = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, c => c.charCodeAt(0))));
    return Array.isArray(value) && value.length === PROFILE_LENGTH ? value : null;
  } catch { return null; }
}

function encodeProfile(profile) {
  const bytes = new TextEncoder().encode(JSON.stringify(profile));
  if (bytes.length > 16384) throw Error("Profile exceeds calculation limit");
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function prepareProofProfile(profile) {
  if (!Array.isArray(profile) || profile.length !== PROFILE_LENGTH) {
    throw Error("A real 25-field browser profile is required");
  }
  const work = structuredClone(profile);
  work[3] = 1; work[9] = 0;
  return "gAAAAAC" + encodeProfile(work);
}

export async function solvePoW(challenge, profile, options = {}) {
  if (!challenge || typeof challenge.required !== "boolean") throw Error("Invalid PoW challenge");
  if (!challenge.required) return null;
  const { seed, difficulty } = challenge;
  if (typeof seed !== "string" || seed.length < 1 || seed.length > 1024 ||
    typeof difficulty !== "string" || !/^[0-9a-f]{1,8}$/.test(difficulty)) throw Error("Unsupported PoW challenge");
  if (!Array.isArray(profile) || profile.length !== PROFILE_LENGTH) throw Error("Missing genuine PoW profile");
  const maxAttempts = Math.min(500000, options.maxAttempts ?? 500000);
  const deadline = performance.now() + Math.min(10000, options.timeoutMs ?? 8000);
  const work = structuredClone(profile);
  const started = performance.now();
  for (let nonce = 0; nonce < maxAttempts; nonce++) {
    if (performance.now() >= deadline) throw Error("PoW timeout");
    if (options.signal?.aborted) throw Error("PoW cancelled");
    work[3] = nonce; work[9] = Math.round(performance.now() - started);
    const encoded = encodeProfile(work);
    if (hashUtf16(seed + encoded).slice(0, difficulty.length) <= difficulty) {
      return { token: PROFILE_PREFIX + encoded + PROFILE_SUFFIX, attempts: nonce + 1 };
    }
    if (nonce % 2000 === 1999) await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw Error("PoW attempt budget exceeded");
}
