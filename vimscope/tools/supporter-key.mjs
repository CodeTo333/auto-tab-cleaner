#!/usr/bin/env node
// Makes the supporter keys that hide vimscope's Ko-fi buttons.
//
//   node tools/supporter-key.mjs init
//       Once: makes the signing key pair. The PRIVATE key goes to
//       ~/.config/vimscope/supporter-private.jwk (never into this repo —
//       anyone with it can make keys). Prints the public key to paste into
//       supporter.js's PUBLIC_KEYS. Refuses to overwrite an existing one.
//
//   node tools/supporter-key.mjs make picker "who it's for"
//   node tools/supporter-key.mjs make socials "who it's for"
//   node tools/supporter-key.mjs make all "who it's for"
//       A key for one supporter, each tier including the ones below it:
//       "picker" ($5) hides the Ko-fi button in tabs and bookmarks mode,
//       "socials" ($50) the social icons there too, "all" ($100) all of
//       that and the settings pages' Ko-fi card and buttons.
//       Send them the printed VS1.… line; they paste it on the options page.
//
//   node tools/supporter-key.mjs check VS1.…
//       Says whether a key is valid, and what it's for.
//
// Keys are ECDSA P-256 signatures over a small JSON payload, checked by the
// extension with WebCrypto against PUBLIC_KEYS — nothing goes online.
import { webcrypto as crypto } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PRIVATE_PATH = process.env.VIMSCOPE_SUPPORTER_KEY || path.join(os.homedir(), ".config", "vimscope", "supporter-private.jwk");
const ALG = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
const b64u = (buf) => Buffer.from(buf).toString("base64url");

async function init() {
  if (fs.existsSync(PRIVATE_PATH)) {
    console.error(`${PRIVATE_PATH} already exists — not overwriting it (keys made with it would stop working).`);
    process.exit(1);
  }
  const pair = await crypto.subtle.generateKey(ALG, true, ["sign", "verify"]);
  const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  fs.mkdirSync(path.dirname(PRIVATE_PATH), { recursive: true });
  fs.writeFileSync(PRIVATE_PATH, JSON.stringify(priv), { mode: 0o600 });
  console.log(`Private key: ${PRIVATE_PATH} (back it up somewhere safe; keep it secret)`);
  console.log(`Add to PUBLIC_KEYS in supporter.js:\n${JSON.stringify({ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y })}`);
}

async function make(tier, to) {
  if (!["picker", "socials", "all", "brand"].includes(tier)) throw new Error('tier must be "picker" ($5), "socials" ($50), "all" ($100) or "brand" ($500)');
  if (!to) throw new Error("say who it's for (a name or email)");
  const jwk = JSON.parse(fs.readFileSync(PRIVATE_PATH, "utf8"));
  // Keys from a private key whose public half isn't in supporter.js
  // wouldn't work: say so instead of printing one.
  const src = fs.readFileSync(new URL("../supporter.js", import.meta.url), "utf8");
  if (!src.includes(`x: "${jwk.x}"`) || !src.includes(`y: "${jwk.y}"`)) {
    throw new Error(`${PRIVATE_PATH} isn't the private half of a key pair in supporter.js's PUBLIC_KEYS, so keys made with it wouldn't work. Put the right private key there (or point VIMSCOPE_SUPPORTER_KEY at it).`);
  }
  const key = await crypto.subtle.importKey("jwk", jwk, ALG, false, ["sign"]);
  const payload = b64u(JSON.stringify({ v: 1, tier, to, d: new Date().toISOString().slice(0, 10) }));
  const sig = await crypto.subtle.sign(SIGN, key, new TextEncoder().encode(payload));
  console.log(`VS1.${payload}.${b64u(sig)}`);
}

async function check(text) {
  globalThis.crypto ??= crypto;
  const src = fs.readFileSync(new URL("../supporter.js", import.meta.url), "utf8");
  new Function(src)();
  const r = await globalThis.VimscopeSupport.verifyKey(text);
  console.log(r ? `valid: ${r.tier} — ${r.to} (${r.d})` : "not a valid key");
  process.exit(r ? 0 : 1);
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === "init") await init();
  else if (cmd === "make") await make(args[0], args.slice(1).join(" "));
  else if (cmd === "check") await check(args[0]);
  else {
    console.error("usage: supporter-key.mjs init | make picker|all \"who\" | check VS1.…");
    process.exit(2);
  }
} catch (e) {
  console.error(String(e.message || e));
  process.exit(1);
}
