// Password hashing that fits inside Convex's 1s mutation limit. The previous
// pure-JS Scrypt hashing took longer than 1s and made sign-up and sign-in time
// out. New hashes use PBKDF2-SHA256 through Convex's built-in WebCrypto; old
// Scrypt hashes are still verified by the caller's legacy verifier.

const HASH_PREFIX = "pbkdf2-sha256";
const HASH_ITERATIONS = 600_000;
const MAX_ITERATIONS = 2_000_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

export type LegacyVerifySecret = (
  secret: string,
  hash: string,
) => Promise<boolean>;

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function fromHex(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new Uint8Array(salt),
      iterations,
    },
    keyMaterial,
    KEY_BYTES * 8,
  );
  return new Uint8Array(bits);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export async function hashPasswordSecret(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await deriveKey(password, salt, HASH_ITERATIONS);
  return `${HASH_PREFIX}$${String(HASH_ITERATIONS)}$${toHex(salt)}$${toHex(key)}`;
}

function isPbkdf2Hash(storedHash: string): boolean {
  return storedHash.startsWith(`${HASH_PREFIX}$`);
}

export function isPasswordHashCurrent(storedHash: string): boolean {
  return storedHash.startsWith(
    `${HASH_PREFIX}$${String(HASH_ITERATIONS)}$`,
  );
}

export async function verifyPasswordSecret(
  password: string,
  storedHash: string,
  legacyVerify: LegacyVerifySecret,
): Promise<boolean> {
  if (!isPbkdf2Hash(storedHash)) {
    return await legacyVerify(password, storedHash);
  }
  const parts = storedHash.split("$");
  if (parts.length !== 4) return false;
  const [, iterationText, saltHex, keyHex] = parts;
  if (!iterationText || !saltHex || !keyHex) return false;
  const iterations = Number(iterationText);
  if (
    !Number.isSafeInteger(iterations) ||
    iterations <= 0 ||
    iterations > MAX_ITERATIONS
  ) {
    return false;
  }
  const salt = fromHex(saltHex);
  const expected = fromHex(keyHex);
  if (!salt || !expected || expected.length !== KEY_BYTES) return false;
  const actual = await deriveKey(password, salt, iterations);
  return constantTimeEqual(actual, expected);
}
