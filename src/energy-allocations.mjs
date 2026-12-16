const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;

export function allocationReading(input) {
  const { month, pool = null, devices = null } = input ?? {};
  if (typeof month !== "string" || !monthPattern.test(month) ||
      ![pool, devices].every(kwh => kwh === null || (Number.isFinite(kwh) && kwh >= 0)) ||
      !Number.isFinite((pool ?? 0) + (devices ?? 0))) return null;
  return { month, pool, devices };
}
