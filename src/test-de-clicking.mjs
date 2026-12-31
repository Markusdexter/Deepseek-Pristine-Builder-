/**
 * Oracle tests for De-Clicking Impulse Isolation — Item 30
 * Must go GREEN before advancing.
 */
import { createDeClicker, deClick } from './de-clicking.mjs';

function assert(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  console.log('PASS: ' + msg);
}

function makeImpulse(len, pos, amp = 1.0) {
  const x = new Float64Array(len);
  for (let i = 0; i < len; i++) x[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / 48000);
  x[pos] = amp;
  return x;
}

console.log('=== De-Clicking Oracles ===');

// 1. Identity on clean signal
{
  const clean = new Float64Array(256);
  for (let i = 0; i < clean.length; i++) clean[i] = 0.2 * Math.sin(i * 0.05);
  const dc = createDeClicker({ threshold: 5 });
  const out = dc.processBuffer(clean);
  let maxDiff = 0;
  for (let i = 0; i < clean.length; i++) maxDiff = Math.max(maxDiff, Math.abs(out[i] - clean[i]));
  assert(maxDiff < 1e-12, 'clean signal is identity (maxDiff < 1e-12)');
}

// 2. Isolated click is removed
{
  const x = makeImpulse(200, 100, 5.0);
  const out = deClick(x, { windowHalf: 5, threshold: 2.5, method: 'median' });
  assert(Math.abs(out[100]) < 0.5, 'click sample attenuated (was 5.0, now < 0.5)');
  assert(Math.abs(out[99] - x[99]) < 1e-10, 'neighbor left preserved');
  assert(Math.abs(out[101] - x[101]) < 1e-10, 'neighbor right preserved');
}

// 3. Interpolation method also works
{
  const x = makeImpulse(100, 50, -4.0);
  const out = deClick(x, { windowHalf: 4, threshold: 2.0, method: 'interp' });
  assert(Math.abs(out[50]) < 1.0, 'interp removes click');
}

// 4. Invalid params rejected
{
  let threw = false;
  try { createDeClicker({ windowHalf: 0 }); } catch { threw = true; }
  assert(threw, 'windowHalf=0 rejected');
  threw = false;
  try { createDeClicker({ threshold: -1 }); } catch { threw = true; }
  assert(threw, 'negative threshold rejected');
  threw = false;
  try { createDeClicker({ method: 'bad' }); } catch { threw = true; }
  assert(threw, 'invalid method rejected');
}

// 5. Short click run handled
{
  const x = new Float64Array(80);
  for (let i = 0; i < 80; i++) x[i] = 0.05;
  x[30] = 3; x[31] = 3.2; x[32] = 2.8;
  const out = deClick(x, { windowHalf: 5, threshold: 2.5, method: 'median', maxClickLength: 10 });
  assert(Math.abs(out[30]) < 0.5 && Math.abs(out[31]) < 0.5 && Math.abs(out[32]) < 0.5, '3-sample click run removed');
}

console.log('\nALL ORACLES GREEN — Item 30 De-Clicking PASS');
