import assert from 'node:assert/strict';
import test from 'node:test';
import { edgeHandlePoint, pathSamples } from '../src/utils/edgeHandlePoint.mjs';

const near = (actual, expected, tolerance = 0.5) => {
  for (const key of Object.keys(expected)) assert.ok(Math.abs(actual[key] - expected[key]) <= tolerance, `${key}: ${actual[key]} instead of ${expected[key]}`);
};

test('path samples follow lines and curves by length, with the normal at each point', () => {
  const [start, middle, end] = pathSamples('M 0 0 L 300 0 L 300 100', [0, 0.5, 1]);
  near(start, { x: 0, y: 0, nx: 0, ny: 1 }, 0.001);
  near(middle, { x: 200, y: 0, nx: 0, ny: 1 }, 0.001);
  near(end, { x: 300, y: 100, nx: -1, ny: 0 }, 0.001);
  // The cubic that approximates a quarter circle of radius 1000.
  const [quarter] = pathSamples('M 1000.0 0.0 C 1000.0 552.3, 552.3 1000.0, 0.0 1000.0', [0.5]);
  near(quarter, { x: 707.1, y: 707.1 }, 2);
  near(quarter, { nx: -0.707, ny: -0.707 }, 0.02);
});

test('a path without length gives points, never NaN', () => {
  for (const sample of pathSamples('M 5 5 L 5 5', [0, 0.5, 1])) near(sample, { x: 5, y: 5 }, 0);
  assert.deepEqual(edgeHandlePoint(''), { x: 0, y: 0 });
});
