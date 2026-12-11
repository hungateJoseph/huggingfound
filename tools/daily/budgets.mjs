// How long things may take, in milliseconds: past the first a warning, past the second a failure.
export const BUDGETS = {
  firstByte: [800, 1800],
  load: [4000, 8000],
  largestPaint: [2500, 4000],
  shift: [0.1, 0.25],
  search: [3000, 8000],
  window: [1500, 4000],
  pageWeightKb: [3000, 8000],
};
export const grade = (value, [warn, fail]) => (value > fail ? "fail" : value > warn ? "warn" : "ok");
