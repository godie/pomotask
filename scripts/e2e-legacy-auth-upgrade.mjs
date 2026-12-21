#!/usr/bin/env node
/**
 * End-to-end test for the legacy Scrypt -> PBKDF2 password hash upgrade.
 *
 * Starts an isolated local Convex deployment (no cloud deploy key, no change to
 * the repo's .env.local), seeds a user whose password is a real legacy Scrypt
 * hash, signs in through the browser, and checks the stored hash became PBKDF2.
 *
 * The local backend verifies Scrypt well under Convex's 1s mutation limit, so
 * this is the environment where the real upgrade path can run end to end.
 *
 *   pnpm test:e2e:auth-upgrade
 */
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(process.cwd());
const convexBin = join(root, "node_modules", ".bin", "convex");
const tempDir = mkdtempSync(join(tmpdir(), "pomotask-legacy-auth-"));

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 5173;
      server.close(() => resolvePort(port));
    });
  });
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function convex(args) {
  return execFileSync(convexBin, args, {
    cwd: tempDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  const detail = lastError instanceof Error ? `: ${lastError.message}` : "";
  throw new Error(`Timed out waiting for ${label}${detail}`);
}

function stopChild(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolveStop) => {
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The process already exited.
      }
      resolveStop();
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolveStop();
    });
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      clearTimeout(timer);
      resolveStop();
    }
  });
}

function makeLegacyScryptHash(password) {
  // Same parameters and format as Lucia Scrypt used by @convex-dev/auth:
  // salt:key, N=16384, r=16, p=1, dkLen=64.
  const salt = crypto.randomBytes(16).toString("hex");
  const key = crypto
    .scryptSync(password.normalize("NFKC"), salt, 64, {
      N: 16384,
      r: 16,
      p: 1,
      maxmem: 128 * 1024 * 1024,
    })
    .toString("hex");
  return `${salt}:${key}`;
}

function makeAuthEnv(vitePort) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwtPrivateKey = privateKey
    .export({ type: "pkcs8", format: "pem" })
    .trimEnd()
    .replace(/\n/g, " ");
  const jwks = JSON.stringify({
    keys: [{ use: "sig", ...publicKey.export({ format: "jwk" }) }],
  });
  const envFile = join(tempDir, "convex-env");
  writeFileSync(
    envFile,
    [
      `SITE_URL=http://localhost:${String(vitePort)}`,
      `AUTH_SECRET=${crypto.randomBytes(32).toString("hex")}`,
      `JWT_PRIVATE_KEY=${jwtPrivateKey}`,
      `JWKS=${jwks}`,
    ].join("\n") + "\n",
  );
  return envFile;
}

function seedLegacyAccount(email, password) {
  const legacyHash = makeLegacyScryptHash(password);
  const usersFile = join(tempDir, "seed-users.jsonl");
  writeFileSync(usersFile, JSON.stringify({ email }) + "\n");
  convex(["import", "--append", "--table", "users", usersFile]);

  const users = JSON.parse(convex(["data", "users", "--format", "json"]));
  const user = users.find((candidate) => candidate.email === email);
  if (!user || typeof user._id !== "string") {
    throw new Error("Seeded user was not found in the local deployment");
  }

  const accountsFile = join(tempDir, "seed-accounts.jsonl");
  writeFileSync(
    accountsFile,
    JSON.stringify({
      userId: user._id,
      provider: "password",
      providerAccountId: email,
      secret: legacyHash,
    }) + "\n",
  );
  convex(["import", "--append", "--table", "authAccounts", accountsFile]);
  return legacyHash;
}

function storedHash(email) {
  const output = convex([
    "run",
    "authHash:getPasswordHash",
    JSON.stringify({ email }),
  ]);
  const parsed = JSON.parse(output);
  return typeof parsed === "string" ? parsed : null;
}

async function main() {
  const [cloudPort, sitePort, vitePort] = await Promise.all([
    freePort(),
    freePort(),
    freePort(),
  ]);

  cpSync(join(root, "convex"), join(tempDir, "convex"), { recursive: true });
  writeFileSync(
    join(tempDir, "package.json"),
    readFileSync(join(root, "package.json"), "utf8"),
  );
  symlinkSync(join(root, "node_modules"), join(tempDir, "node_modules"), "dir");
  execFileSync(
    process.execPath,
    [join(root, "scripts", "generate-convex-types.mjs")],
    { cwd: tempDir, stdio: ["ignore", "ignore", "inherit"] },
  );

  const env = {
    ...process.env,
    CONVEX_AGENT_MODE: "anonymous",
    CONVEX_DEPLOYMENT: "",
    CONVEX_DEPLOY_KEY: "",
    CONVEX_SELF_HOSTED_URL: "",
    CONVEX_SELF_HOSTED_ADMIN_KEY: "",
    VITE_CONVEX_URL: "",
    VITE_CONVEX_SITE_URL: "",
  };
  const child = spawn(
    convexBin,
    [
      "dev",
      "--local",
      "--local-cloud-port",
      String(cloudPort),
      "--local-site-port",
      String(sitePort),
      "--tail-logs",
      "disable",
    ],
    {
      cwd: tempDir,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk;
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk;
  });

  try {
    const convexUrl = await waitFor(
      () => {
        const envPath = join(tempDir, ".env.local");
        if (!existsSync(envPath)) return null;
        const match = readFileSync(envPath, "utf8").match(
          /^VITE_CONVEX_URL=(.+)$/m,
        );
        return match?.[1]?.trim() ?? null;
      },
      60_000,
      "local Convex deployment",
    );

    await waitFor(
      () => {
        convex([
          "run",
          "authHash:getPasswordHash",
          JSON.stringify({ email: "probe@example.com" }),
        ]);
        return true;
      },
      60_000,
      "Convex functions",
    );

    convex([
      "env",
      "set",
      "--from-file",
      makeAuthEnv(vitePort),
      "--force",
    ]);

    const email = `legacy-e2e-${String(Date.now())}@example.com`;
    const password = "e2e-password-123";
    const legacyHash = seedLegacyAccount(email, password);
    const before = storedHash(email);
    if (before !== legacyHash) {
      throw new Error("Expected a legacy Scrypt hash before sign-in");
    }

    execFileSync(
      "pnpm",
      [
        "exec",
        "playwright",
        "test",
        "src/tests/e2e/auth-legacy-upgrade.spec.ts",
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          E2E_LEGACY_AUTH: "1",
          E2E_CONVEX_URL: convexUrl,
          E2E_PORT: String(vitePort),
          E2E_LEGACY_EMAIL: email,
          E2E_LEGACY_PASSWORD: password,
        },
        stdio: "inherit",
      },
    );

    const after = storedHash(email);
    if (!after || !after.startsWith("pbkdf2-sha256$600000$")) {
      throw new Error(
        `Expected upgraded PBKDF2 hash after sign-in, got: ${String(after).slice(0, 40)}`,
      );
    }
    console.log("Legacy Scrypt -> PBKDF2 upgrade E2E passed.");
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : String(error),
    );
    console.error("--- local Convex logs (tail) ---");
    console.error(logs.split("\n").slice(-40).join("\n"));
    process.exitCode = 1;
  } finally {
    await stopChild(child);
    rmSync(tempDir, { recursive: true, force: true });
  }
}

await main();
