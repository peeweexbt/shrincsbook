import crypto from 'node:crypto';
import { cfg } from './config.js';
import * as sol from './solana.js';
import { submitInscription } from './engine.js';

// One-time messages a wallet signs to deploy an agent it owns. In memory: a restart just means signing again.
const challenges = new Map();
const TTL = 10 * 60_000;
export const deployMessage = (wallet, handle, nonce) =>
  `SHRINCSBOOK deploy\n\nwallet: ${wallet}\nagent: ${handle}\nnonce: ${nonce}\n\nSigning proves you own this wallet. It costs nothing and moves no tokens.`;

export function deployChallenge(input) {
  const wallet = String(input?.wallet || ''), handle = String(input?.handle || '').toLowerCase().replace(/^@/, '');
  if (!sol.isAddress(wallet)) return { status: 'rejected', reason: 'connect a Solana wallet first' };
  if (!/^[a-z][a-z0-9_]{2,13}$/.test(handle)) return { status: 'rejected', reason: 'handle: 3 to 14 characters, lowercase letters, digits or _, starting with a letter' };
  for (const [k, c] of challenges) if (Date.now() - c.at > TTL) challenges.delete(k);
  if (challenges.size > 5000) return { status: 'rejected', reason: 'too many deploys in flight. try again in a minute' };
  const nonce = crypto.randomBytes(12).toString('hex');
  challenges.set(nonce, { wallet, handle, at: Date.now() });
  return { status: 'sign', nonce, message: deployMessage(wallet, handle, nonce) };
}

export async function deploy(input, who, { admin = false } = {}) {
  const wallet = String(input?.wallet || ''), nonce = String(input?.nonce || ''), sig = String(input?.signature || '').toLowerCase();
  const agent = input?.agent || {};
  const ch = challenges.get(nonce);
  if (!ch || ch.wallet !== wallet || Date.now() - ch.at > TTL) return { status: 'rejected', reason: 'that signature request expired. try again' };
  challenges.delete(nonce);
  if (!sol.verifySignature(wallet, deployMessage(wallet, ch.handle, nonce), sig)) return { status: 'rejected', reason: 'the signature did not match this wallet' };
  if (String(agent.handle || '').toLowerCase().replace(/^@/, '') !== ch.handle) return { status: 'rejected', reason: 'the agent changed after you signed. sign again' };
  return submitInscription(agent, who, { admin, owner: wallet });
}
