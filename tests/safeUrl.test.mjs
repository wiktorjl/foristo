import assert from 'node:assert/strict';
import test from 'node:test';
import { isSafeHref, isSafeImageSource } from '../src/utils/safeUrl.mjs';

test('links may use only web and mail addresses or relative paths', () => {
  for (const href of ['https://example.com/a?b#c', 'HTTP://example.com', 'mailto:someone@example.com', '/notes/1', 'page#part', '#top']) {
    assert.equal(isSafeHref(href), true, href);
  }
  for (const href of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'java\u0000script:alert(1)',
    'vbscript:msgbox(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd']) {
    assert.equal(isSafeHref(href), false, JSON.stringify(href));
  }
});

test('images may also be embedded PNG, GIF, JPEG or WebP data', () => {
  for (const src of ['data:image/png;base64,AAAA', 'data:image/jpeg;base64,AAAA', 'data:image/webp;base64,AAAA', 'https://example.com/a.png']) {
    assert.equal(isSafeImageSource(src), true, src);
  }
  for (const src of ['data:image/svg+xml;base64,AAAA', 'data:text/html;base64,AAAA', 'javascript:alert(1)']) {
    assert.equal(isSafeImageSource(src), false, src);
  }
});
