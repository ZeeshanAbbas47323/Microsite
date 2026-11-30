import type { Db } from '../db';
import type { Prisma, RiskLevel } from '../generated/prisma/client';

type Client = Db | Prisma.TransactionClient;

export interface RiskInput {
  storeId: string;
  phone: string;
  name: string;
  address: string;
  totalMinor: number;
}

export interface RiskResult {
  score: number;
  level: RiskLevel;
  /** Short, merchant-facing reasons, worst first. */
  reasons: string[];
}

export const HIGH_RISK = 60;
export const MEDIUM_RISK = 30;

/** Names people type when they are not serious: "test", "asdf", "aaa", "dasdas", digits. */
function looksFake(name: string) {
  const n = name.trim().toLowerCase();
  if (/\d/.test(n) || n.length < 3) return true;
  if (/^(test|testing|asdf|qwerty|abc|xyz|fake|no name|none|null|admin)\b/.test(n)) return true;
  if (/(.)\1{3,}/.test(n)) return true; // aaaa
  const word = n.replace(/\s+/g, '');
  // A short chunk repeated: "dasdas", "abab", "lolol"
  for (let size = 2; size <= 4; size++) {
    const chunk = word.slice(0, size);
    if (word.length >= size * 2 && chunk.repeat(Math.ceil(word.length / size)).startsWith(word))
      return true;
  }
  return false;
}

/** An address a rider can find usually has a house / street / block number and some words. */
function vagueAddress(address: string) {
  const a = address.trim();
  return a.length < 15 || !/\d/.test(a) || a.split(/\s+/).length < 3;
}

const money = (minor: number) =>
  `Rs ${Math.round(minor / 100).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;

/**
 * Fake order shield: scores a cash-on-delivery order from what this store already knows.
 * Nothing leaves the store; the merchant sees the reasons and decides.
 */
export async function assessRisk(
  db: Client,
  input: RiskInput,
  now = new Date(),
): Promise<RiskResult> {
  const signals: [number, string][] = [];
  const day = new Date(now.getTime() - 86_400_000);
  const since = new Date(now.getTime() - 90 * 86_400_000);

  const [cancelled, declined, recent, good, average] = await Promise.all([
    db.order.count({
      where: { storeId: input.storeId, customerPhone: input.phone, status: 'cancelled' },
    }),
    db.order.count({
      where: { storeId: input.storeId, customerPhone: input.phone, confirmStatus: 'declined' },
    }),
    db.order.count({
      where: { storeId: input.storeId, customerPhone: input.phone, createdAt: { gte: day } },
    }),
    db.order.count({
      where: {
        storeId: input.storeId,
        customerPhone: input.phone,
        status: 'synced',
        createdAt: { lt: day },
      },
    }),
    db.order.aggregate({
      where: { storeId: input.storeId, status: { not: 'cancelled' }, createdAt: { gte: since } },
      _avg: { total: true },
      _count: { _all: true },
    }),
  ]);

  if (cancelled + declined > 0)
    signals.push([
      Math.min(60, 35 + (cancelled + declined - 1) * 15),
      `${cancelled + declined} earlier ${cancelled + declined === 1 ? 'order' : 'orders'} from this number cancelled or refused`,
    ]);
  if (recent >= 2)
    signals.push([recent >= 4 ? 40 : 25, `${recent + 1} orders from this number in 24 hours`]);
  if (looksFake(input.name))
    signals.push([30, `Name looks made up ("${input.name.trim().slice(0, 30)}")`]);
  if (vagueAddress(input.address)) signals.push([20, 'Address has no house or street number']);

  const avgMinor = Math.round(Number(average._avg.total ?? 0) * 100);
  const big =
    good === 0 &&
    (input.totalMinor >= 2_500_000 ||
      (average._count._all >= 5 && input.totalMinor > avgMinor * 3));
  if (big) signals.push([25, `First order and unusually large (${money(input.totalMinor)})`]);
  else if (good === 0 && signals.length) signals.push([10, 'First order from this number']);
  if (good > 0)
    signals.push([
      -20 * Math.min(2, good),
      `${good} delivered or confirmed ${good === 1 ? 'order' : 'orders'} before`,
    ]);

  const score = Math.max(
    0,
    Math.min(
      100,
      signals.reduce((n, [points]) => n + points, 0),
    ),
  );
  const reasons = signals.sort((a, b) => b[0] - a[0]).map(([, reason]) => reason);
  return {
    score,
    level: score >= HIGH_RISK ? 'high' : score >= MEDIUM_RISK ? 'medium' : 'low',
    reasons,
  };
}
