'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const readPublic = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

test('l’inscription présente un état de confirmation accessible sans stocker de session', () => {
  const html = readPublic('register.html');
  const script = readPublic('js/pages/register.js');
  const styles = readPublic('css/style.css');

  assert.match(html, /id="verification-pending"[^>]*hidden[^>]*aria-live="polite"/);
  assert.match(html, /id="verification-email" class="email-verification-address"/);
  assert.match(script, /Api\.post\('\/auth\/renvoyer-verification-public'/);
  assert.doesNotMatch(script, /Api\.setSession\(/,
    'l’inscription en attente ne doit ni persister un Bearer natif, ni rediriger vers l’espace métier');
  assert.match(script, /verification-email'\)\.textContent/,
    'l’adresse contrôlée par l’utilisateur doit être rendue comme texte, pas comme HTML');
  assert.match(script, /googleButton\.style\.setProperty\('display',\s*'none',\s*'important'\)/,
    'le bouton Google doit rester masqué malgré son display inline posé par initGoogleButton');
  assert.match(styles, /\.email-verification-address\s*\{[^}]*overflow-wrap:\s*anywhere/s,
    'une adresse longue doit pouvoir revenir à la ligne dans le panneau étroit');
  assert.match(styles, /@media \(pointer: coarse\)[\s\S]*?font-size: 16px !important/,
    'les champs email restent à 16px minimum sur pointeur tactile');
});

test('la page de renvoi étiquette le champ email et expose un retour d’état au lecteur d’écran', () => {
  const html = readPublic('verifier-email.html');
  const script = readPublic('js/pages/verifier-email.js');

  assert.match(html, /<label for="resend-email">Adresse email<\/label>/);
  assert.match(html, /<input type="email" id="resend-email"[^>]*required/);
  assert.match(html, /id="resend-result" role="status" aria-live="polite"/);
  assert.match(html, /id="login-link"[^>]*hidden/);
  assert.match(script, /Api\.post\('\/auth\/verifier-email'/);
  assert.match(script, /Api\.post\('\/auth\/renvoyer-verification-public'/);
  assert.doesNotMatch(script, /innerHTML\s*=/);
});
