'use strict';

// Une erreur de syntaxe dans un script de page laisse l'écran entièrement vide : chaque fichier
// de public/js doit au minimum être analysable.

const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../../public/js');

for (const file of fs.readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.js'))) {
  test('public/js/' + file + ' : syntaxe valide', () => {
    new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
  });
}
