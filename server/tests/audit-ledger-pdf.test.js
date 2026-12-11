'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { genererPdfDepuisHtml, urlPdfHtmlAutorisee } = require('../utils/pdf');

test("le PDF du registre bloque les requêtes réseau et n'autorise que des ressources embarquées inertes", () => {
  assert.equal(urlPdfHtmlAutorisee('about:blank'), true);
  assert.equal(urlPdfHtmlAutorisee('data:image/png;base64,AAAA'), true);
  assert.equal(urlPdfHtmlAutorisee('data:font/woff2;base64,AAAA'), true);
  assert.equal(urlPdfHtmlAutorisee('blob:https://example.test/id'), true);
  assert.equal(urlPdfHtmlAutorisee('https://attacker.example/collect'), false);
  assert.equal(urlPdfHtmlAutorisee('http://127.0.0.1:3306/'), false);
  assert.equal(urlPdfHtmlAutorisee('file:///etc/passwd'), false);
  assert.equal(urlPdfHtmlAutorisee('data:text/html,<script>alert(1)</script>'), false);
});

test('le rendu HTML refuse un contenu vide ou démesuré avant de lancer Chromium', async () => {
  await assert.rejects(genererPdfDepuisHtml(''), { name: 'TypeError' });
  await assert.rejects(genererPdfDepuisHtml('x'.repeat(5 * 1024 * 1024 + 1)), { name: 'RangeError' });
});
