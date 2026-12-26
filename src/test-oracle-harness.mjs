import { assertClose, computeDC, hasNaNOrInf } from './oracle-harness.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const samples = new Float64Array([0.05, 0.15, -0.10]);
const before = samples.slice();
assertClose(computeDC(samples), 0.1 / 3, 1e-12, 'DC is arithmetic mean');
assert(samples.every((value, index) => value === before[index]), 'computeDC does not mutate input');
assert(computeDC(new Float64Array(0)) === 0, 'empty DC buffer returns zero');
assert(computeDC(null) === 0, 'absent DC buffer returns zero');
assert(Number.isNaN(computeDC([1, NaN])), 'computeDC propagates non-finite input as NaN');
assert(Number.isNaN(computeDC([Infinity])), 'computeDC does not hide infinity');

assert(hasNaNOrInf(samples) === false, 'finite typed-array samples');
assert(hasNaNOrInf([NaN]) === true, 'detect NaN');
assert(hasNaNOrInf([Infinity]) === true, 'detect positive infinity');
assert(hasNaNOrInf([-Infinity]) === true, 'detect negative infinity');
assert(hasNaNOrInf([]) === false, 'empty buffer has no non-finite samples');
assert(hasNaNOrInf(null) === false, 'absent buffer has no non-finite samples');

console.log('Oracle Harness utility regression tests: ALL PASS');
