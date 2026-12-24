/** The sum of `nums`; 0 for an empty list. */
export function sum(nums: number[]): number {
  return nums.reduce((a, b) => a + b, 0);
}

/** The arithmetic mean of `nums`; 0 for an empty list. */
export function mean(nums: number[]): number {
  return nums.length === 0 ? 0 : sum(nums) / nums.length;
}
