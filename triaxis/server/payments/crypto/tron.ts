import { createHash } from 'node:crypto';

const base58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const usdtContract = 'a614f803b6fd780986a42c78ec9c7f77e6ded13c';
const transferTopic = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export const usdtUnits = 1_000_000;

function sha256(input: Uint8Array) {
  return createHash('sha256').update(input).digest();
}

/** Verify the Base58Check address and return its 20-byte form for event logs. */
export function tronAddress(wallet: string): string | null {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(wallet)) return null;

  let value = 0n;
  for (const character of wallet) {
    value = value * 58n + BigInt(base58.indexOf(character));
  }

  const bytes = Buffer.from(value.toString(16), 'hex');
  if (bytes.length !== 25 || bytes[0] !== 0x41) return null;
  const body = bytes.subarray(0, 21);
  if (!sha256(sha256(body)).subarray(0, 4).equals(bytes.subarray(21))) return null;
  return body.subarray(1).toString('hex');
}

export function receivingWallet(): string | null {
  const wallet = process.env.TRIAXIS_TRON_WALLET?.trim();
  if (!wallet) return null;
  const address = tronAddress(wallet);
  return address && address !== usdtContract ? wallet : null;
}

export function transactionHash(input: string): string | null {
  const hash = typeof input === 'string' ? input.trim().replace(/^0x/i, '').toLowerCase() : '';
  return /^[a-f0-9]{64}$/.test(hash) ? hash : null;
}

interface Receipt {
  id?: string;
  result?: string;
  receipt?: { result?: string };
  blockTimeStamp?: number;
  log?: Array<{ address?: string; topics?: string[]; data?: string }>;
}

interface ExpectedTransfer {
  wallet: string;
  amountUnits: number;
  createdAt: number;
  expiresAt: number;
}

export type TransferCheck =
  | { status: 'waiting' }
  | { status: 'rejected'; message: string }
  | { status: 'confirmed'; logIndex: number };

export async function checkTronTransfer(hash: string, expected: ExpectedTransfer): Promise<TransferCheck> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const apiKey = process.env.TRONGRID_API_KEY?.trim();
  if (apiKey) headers['TRON-PRO-API-KEY'] = apiKey;

  const response = await fetch('https://api.trongrid.io/walletsolidity/gettransactioninfobyid', {
    method: 'POST',
    headers,
    body: JSON.stringify({ value: hash }),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => null);
  if (!response?.ok) return { status: 'waiting' };

  const receipt = await response.json().catch(() => null) as Receipt | null;
  const time = receipt?.blockTimeStamp;
  if (receipt?.id !== hash || typeof time !== 'number' || !Number.isSafeInteger(time)) {
    return { status: 'waiting' };
  }
  if (receipt.result === 'FAILED' || (receipt.receipt?.result && receipt.receipt.result !== 'SUCCESS')) {
    return { status: 'rejected', message: 'This transaction failed on TRON. Check your withdrawal history.' };
  }
  if (time < expected.createdAt || time > expected.expiresAt) {
    return { status: 'rejected', message: 'This transaction was recorded outside this checkout’s payment window.' };
  }

  const recipient = tronAddress(expected.wallet);
  const amount = expected.amountUnits.toString(16).padStart(64, '0');
  const logIndex = Array.isArray(receipt.log) && recipient && receipt.receipt?.result === 'SUCCESS'
    ? receipt.log.findIndex(log =>
      log?.address === usdtContract && log.topics?.length === 3 &&
      log.topics[0] === transferTopic && log.topics[2] === recipient.padStart(64, '0') && log.data === amount,
    )
    : -1;
  if (logIndex < 0) {
    return { status: 'rejected', message: 'This transaction has no USDT transfer matching this checkout’s address and exact amount.' };
  }
  return { status: 'confirmed', logIndex };
}
