/**
 * Bark Scale oracle tests — Item 32
 * Green: z(1000) ≈ 8.51; monotonic increasing; zero at 0; invalid rejected.
 */
import { hzToBark } from './bark-scale.mjs';

const z1k = hzToBark(1000);
console.log(`z(1000 Hz) = ${z1k.toFixed(3)} (expect ≈ 8.51)`);
if (Math.abs(z1k - 8.51) > 0.05) {
  console.error('FAIL: z(1000) not ≈ 8.51');
  process.exit(1);
}
console.log('Known point green: PASS');

// Monotonic
const z100 = hzToBark(100);
const z500 = hzToBark(500);
const z2k = hzToBark(2000);
if (!(z100 < z500 && z500 < z1k && z1k < z2k)) {
  console.error('FAIL: not monotonic');
  process.exit(1);
}
console.log('Monotonic green: PASS');

// Zero
if (hzToBark(0) !== 0) {
  console.error('FAIL: hzToBark(0) != 0');
  process.exit(1);
}
console.log('Zero green: PASS');

// Red
try {
  hzToBark(-1);
  console.error('FAIL: should reject negative f');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject f<0): PASS');
}

console.log('Bark Scale oracles: ALL PASS');
