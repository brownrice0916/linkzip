import assert from 'node:assert/strict';
import test from 'node:test';
import { derivePatternBackgroundColor, getBackgroundPatternStyle } from '../src/domain/backgroundPatterns.ts';

test('uses the selected color for the pattern and derives a soft background', () => {
  const wallpaper = getBackgroundPatternStyle('grid', '#2563EB');
  assert.equal(wallpaper.backgroundColor, derivePatternBackgroundColor('#2563EB'));
  assert.notEqual(wallpaper.backgroundColor, '#2563EB');
  assert.match(String(wallpaper.backgroundImage), /37, 99, 235/);
  assert.match(String(wallpaper.backgroundImage), /linear-gradient/);
});

test('slightly darkens the background for an almost-white pattern', () => {
  assert.equal(derivePatternBackgroundColor('#FFFFFF'), '#E8E8E8');
});
