import {
  assertClose,
  errorMetric,
  nullTest,
  runOracle,
  spectralDelta
} from './oracle-harness.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function expectThrow(fn, label, ErrorType = Error) {
  let thrown = false;
  try {
    fn();
  } catch (error) {
    thrown = true;
    if (!(error instanceof ErrorType)) {
      throw new Error(`${label}: expected ${ErrorType.name}, received ${error.constructor.name}: ${error.message}`);
    }
  }
  if (!thrown) throw new Error(`${label}: expected the operation to throw`);
}

// Scalar oracle: finite values, inclusive tolerance boundary, and invalid inputs.
assertClose(1, 1, 0, 'exact equality');
assertClose(1, 1.25, 0.25, 'inclusive tolerance boundary');
for (const value of [NaN, Infinity, -Infinity]) {
  expectThrow(() => assertClose(value, 0), `assertClose rejects actual ${value}`, TypeError);
  expectThrow(() => assertClose(0, value), `assertClose rejects expected ${value}`, TypeError);
}
for (const tolerance of [-1, NaN, Infinity, -Infinity, '0.1']) {
  expectThrow(() => assertClose(1, 1, tolerance), `assertClose rejects tolerance ${tolerance}`, RangeError);
}
expectThrow(() => assertClose(1, 2, 0.1, 'real mismatch'), 'assertClose rejects excessive difference');

// Array oracles: valid typed arrays and ordinary arrays.
assert(errorMetric([1, 2], [1, 2]) === 0, 'errorMetric accepts equal arrays');
assert(errorMetric(new Float32Array([1, 2]), new Float64Array([1, 2.000001]), 0.00001) <= 0.00001,
  'errorMetric accepts equal-length mixed typed arrays within tolerance');
assert(spectralDelta([0, 0], [0, 0]) === -240, 'identical finite arrays return finite floor');
assert(spectralDelta(new Float64Array([1, 2]), new Float64Array([1, 2]), -90) === -240,
  'spectralDelta accepts identical typed arrays');
assert(nullTest(new Float64Array([1, 2]), input => input.slice()), 'nullTest identity remains valid');
assert(runOracle([1, 2], input => input.slice(), [1, 2]).length === 2, 'runOracle validates reference buffers');

// NaN and infinities must never become false passes.
for (const value of [NaN, Infinity, -Infinity]) {
  expectThrow(() => errorMetric([value], [0]), `errorMetric rejects actual sample ${value}`, TypeError);
  expectThrow(() => errorMetric([0], [value]), `errorMetric rejects expected sample ${value}`, TypeError);
  expectThrow(() => spectralDelta([value], [0]), `spectralDelta rejects actual sample ${value}`, TypeError);
  expectThrow(() => spectralDelta([0], [value]), `spectralDelta rejects expected sample ${value}`, TypeError);
}

// Length and emptiness are explicit contract violations, not implicit truncation or perfect matches.
for (const compare of [
  () => errorMetric([1, 2], [1]),
  () => errorMetric([1], [1, 2]),
  () => spectralDelta([1, 2], [1]),
  () => spectralDelta([1], [1, 2])
]) {
  expectThrow(compare, 'array comparison rejects mismatched lengths', RangeError);
}
for (const compare of [
  () => errorMetric([], []),
  () => errorMetric(new Float64Array(0), new Float64Array(0)),
  () => spectralDelta([], []),
  () => spectralDelta(new Float64Array(0), new Float64Array(0))
]) {
  expectThrow(compare, 'array comparison rejects empty buffers', RangeError);
}

for (const tolerance of [-1, NaN, Infinity, -Infinity]) {
  expectThrow(() => errorMetric([1], [1], tolerance), `errorMetric rejects tolerance ${tolerance}`, RangeError);
}
for (const threshold of [NaN, Infinity, -Infinity]) {
  expectThrow(() => spectralDelta([1], [1], threshold), `spectralDelta rejects threshold ${threshold}`, TypeError);
}
expectThrow(() => errorMetric(null, [0]), 'errorMetric rejects non-buffer input', TypeError);
expectThrow(() => spectralDelta(new DataView(new ArrayBuffer(8)), [0]), 'spectralDelta rejects DataView', TypeError);
expectThrow(() => runOracle([1], input => input.slice(), []), 'runOracle rejects empty reference', RangeError);
expectThrow(() => assertClose(Number.MAX_VALUE, -Number.MAX_VALUE), 'assertClose rejects finite operands whose difference overflows');
expectThrow(() => errorMetric([Number.MAX_VALUE], [-Number.MAX_VALUE]), 'errorMetric rejects finite samples whose difference overflows');
expectThrow(() => spectralDelta([Number.MAX_VALUE], [-Number.MAX_VALUE]), 'spectralDelta rejects finite samples whose difference overflows', RangeError);
expectThrow(() => errorMetric([1], [1], '0.1'), 'errorMetric rejects non-numeric tolerance', RangeError);
expectThrow(() => spectralDelta([1], [1], '-60'), 'spectralDelta rejects non-numeric threshold', TypeError);

console.log('Oracle Harness finite-comparator regression tests: ALL PASS');
