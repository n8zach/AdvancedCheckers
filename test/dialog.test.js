import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDialog } from '../src/dialog.js';

test('dialog preserves accept, decline, escape and queued decisions', async () => {
  const elements = {};
  const actions = { children: [], replaceChildren() { this.children = []; }, append(...items) { this.children.push(...items); } };
  const listeners = new Map();
  const dialog = {
    querySelector(selector) { return selector === '[data-dialog-actions]' ? actions : (elements[selector] ||= {}); },
    addEventListener(type, handler) { listeners.set(type, handler); },
    showModal() { this.open = true; },
    close() { this.open = false; const handler = listeners.get('close'); listeners.delete('close'); handler(); }
  };
  const previousDocument = globalThis.document;
  let restored = false;
  globalThis.document = {
    activeElement: { focus() { restored = true; } },
    createElement() { return { addEventListener(type, handler) { this[type] = handler; }, focus() {} }; }
  };
  try {
    const decisions = createDialog(dialog);
    const first = decisions.confirm({ heading: 'One', text: 'Question', accept: 'Yes', cancel: 'No' });
    const second = decisions.confirm({ heading: 'Two', text: 'Question', accept: 'Yes', cancel: 'No' });
    await Promise.resolve();
    assert.equal(elements['[data-dialog-title]'].textContent, 'One');
    actions.children[1].click();
    assert.equal(await first, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(elements['[data-dialog-title]'].textContent, 'Two');
    actions.children[0].click();
    assert.equal(await second, false);
    const escaped = decisions.confirm({ heading: 'Three', text: 'Question', accept: 'Yes', cancel: 'No' });
    await new Promise(resolve => setImmediate(resolve));
    dialog.close();
    assert.equal(await escaped, false);
    assert.equal(restored, true);
  } finally {
    globalThis.document = previousDocument;
  }
});
