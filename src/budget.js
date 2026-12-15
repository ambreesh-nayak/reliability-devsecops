// The target is in basis points, so integer arithmetic determines the boundary.
export function budget(input) {
  if (!input || Object.keys(input).sort().join() !== 'failed,targetBps,total') return null;
  const { total, failed, targetBps } = input;
  if (![total, failed, targetBps].every(Number.isSafeInteger) ||
      total < 1 || total > 1e10 || failed < 0 || failed > total ||
      targetBps < 1 || targetBps > 10000) return null;
  const allowed = Math.floor(total * (10000 - targetBps) / 10000);
  return {
    allowed,
    remaining: allowed - failed,
    meetsTarget: failed <= allowed,
    availabilityPercent: Number((100 * (total - failed) / total).toFixed(8))
  };
}
