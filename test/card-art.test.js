import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCards } from '../src/cards.js';
import { cardArtwork } from '../src/card-art.js';

test('every CSV card has its own local pixel art', async () => {
  const cards = parseCards(await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8'));
  const images = await Promise.all(cards.map(async ({ name, artwork }) => {
    assert.match(artwork, /^data\/card-art\/[a-z0-9-]+\.svg$/, name);
    const svg = await readFile(new URL(`../${artwork}`, import.meta.url), 'utf8');
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16" role="img" aria-label="[^"]+" shape-rendering="crispEdges">/);
    assert.doesNotMatch(svg, /undefined|<script|<image|<foreignObject/i);
    for (const [, x, y, fill] of svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="1" height="1" fill="([^"]+)"\/>/g)) {
      assert.ok(Number(x) < 16 && Number(y) < 16, name);
      assert.match(fill, /^#[0-9a-f]{6}$/i);
    }
    // Compare the drawings, not merely their accessibility labels.
    return svg.replace(/aria-label="[^"]+"/, '');
  }));
  assert.equal(new Set(images).size, cards.length);
});

test('unknown or unsafe names get a safe, accessible generic tile', () => {
  const fallback = cardArtwork();
  assert.match(fallback, /aria-label="Unknown card artwork"/);
  for (const name of ['', 'future card', '__proto__', '<script>alert(1)</script>', null, {}]) {
    assert.equal(cardArtwork(name), fallback);
  }
});
