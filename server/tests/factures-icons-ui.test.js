const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const readPublic = (relativePath) => fs.readFileSync(path.join(ROOT, 'public', relativePath), 'utf8');

const facturesPage = readPublic('factures.html');
const billingUi = readPublic(path.join('js', 'billing-ui.js'));
const iconSource = readPublic(path.join('js', 'icons.js'));

function readIconNames(source) {
  const paths = source.match(/const PATHS = \{([\s\S]*?)\n  \};/);
  assert.ok(paths, 'Le dictionnaire PATHS du moteur SVG doit exister.');

  return new Set(Array.from(
    paths[1].matchAll(/^\s*(?:'([^']+)'|"([^"]+)"|([a-z][a-z0-9-]*))\s*:/gm),
    (match) => match[1] || match[2] || match[3]
  ));
}

describe('Facturation — cohérence de l’iconographie SVG', () => {
  test('les quatre KPI conservent les mêmes icônes et libellés au chargement et après réponse API', () => {
    const staticStats = facturesPage.match(/<section class="billing-stats"[\s\S]*?<\/section>/);
    assert.ok(staticStats, 'La section des quatre statistiques doit exister.');

    const staticCards = Array.from(
      staticStats[0].matchAll(
        /<span class="billing-stat-icon ([^"]+)"><i class="ic" data-icon="([^"]+)"><\/i><\/span><span class="billing-stat-label">([^<]+)<\/span>/g
      ),
      (match) => ({ tone: match[1], icon: match[2], label: match[3] })
    );

    const dynamicCardsSource = billingUi.match(/const cards = \[([\s\S]*?)\n      \];/);
    assert.ok(dynamicCardsSource, 'La liste des KPI chargés depuis l’API doit exister.');

    const dynamicCards = Array.from(
      dynamicCardsSource[1].matchAll(/icon:\s*'([^']+)'[\s\S]*?tone:\s*'([^']+)'[\s\S]*?label:\s*'([^']+)'/g),
      (match) => ({ icon: match[1], tone: match[2], label: match[3] })
    );

    const expected = [
      { icon: 'wallet', tone: 'tone-blue', label: 'Chiffre d’affaires' },
      { icon: 'file-check', tone: 'tone-green', label: 'Factures payées' },
      { icon: 'clock', tone: 'tone-purple', label: 'En attente' },
      { icon: 'alert-triangle', tone: 'tone-amber', label: 'En retard' }
    ];

    assert.deepEqual(staticCards, expected, 'Les KPI HTML doivent afficher les icônes et couleurs attendues.');
    assert.deepEqual(dynamicCards, expected, 'Les KPI reconstruits après l’appel API doivent rester identiques.');
    assert.match(billingUi, /Icon\(card\.icon\)/, 'Le rendu dynamique doit utiliser le moteur SVG existant.');
  });

  test('toutes les icônes statiques et dynamiques de la page existent dans le moteur SVG', () => {
    const availableIcons = readIconNames(iconSource);
    const staticIcons = Array.from(facturesPage.matchAll(/data-icon="([^"]+)"/g), (match) => match[1]);
    const directDynamicIcons = Array.from(
      billingUi.matchAll(/\bIcon\(\s*['"]([^'"]+)['"]\s*\)/g),
      (match) => match[1]
    );
    const kpiSource = billingUi.match(/const cards = \[([\s\S]*?)\n      \];/);
    assert.ok(kpiSource, 'La liste des KPI doit exister.');
    const kpiIcons = Array.from(kpiSource[1].matchAll(/icon:\s*'([^']+)'/g), (match) => match[1]);
    const requestedIcons = [...staticIcons, ...directDynamicIcons, ...kpiIcons];
    const missingIcons = [...new Set(requestedIcons)].filter((name) => !availableIcons.has(name));

    assert.deepEqual(missingIcons, [], 'Aucune icône utilisée par la page ne doit être absente de PATHS.');
  });

  test('les filtres de factures conservent leur icône et leur action', () => {
    assert.match(facturesPage, /data-filter=""[^>]*data-sf-click="filterStatut"[^>]*data-sf-args='\[""\]'/);
    assert.match(facturesPage, /data-filter="en_attente"[^>]*data-sf-click="filterStatut"[^>]*data-sf-args='\["en_attente"\]'/);
    assert.match(facturesPage, /data-filter="payee"[^>]*data-sf-click="filterStatut"[^>]*data-sf-args='\["payee"\]'/);
    assert.match(facturesPage, /data-filter="en_retard"[^>]*data-sf-click="filterStatut"[^>]*data-sf-args='\["en_retard"\]'/);
    assert.match(facturesPage, /data-icon="file-stack"/);
    assert.match(facturesPage, /data-icon="check-circle"/);
    assert.match(facturesPage, /data-icon="alert-circle"/);
  });
});

test('le moteur SVG rend et hydrate correctement les nouvelles icônes de facturation', () => {
  const vm = require('node:vm');
  const warnings = [];
  const sandboxWindow = {};
  const sandboxDocument = {
    addEventListener() {},
    createElement() {
      const svgNode = {
        attributes: {},
        setAttribute(name, value) {
          this.attributes[name] = value;
        }
      };
      const holder = { firstElementChild: null };
      Object.defineProperty(holder, 'innerHTML', {
        set(html) {
          const className = html.match(/<svg\b[^>]*class="([^"]+)"/)?.[1] || '';
          svgNode.attributes.class = className;
          holder.firstElementChild = svgNode;
        }
      });
      return holder;
    }
  };

  vm.runInNewContext(iconSource, {
    window: sandboxWindow,
    document: sandboxDocument,
    console: { warn(message) { warnings.push(message); } }
  });

  for (const name of ['wallet', 'file-check']) {
    const svg = sandboxWindow.Icon(name);
    assert.match(svg, /^<svg class="icon" viewBox="0 0 24 24"/);
    assert.match(svg, /stroke="currentColor"/);
    assert.match(svg, /stroke-width="1\.8"/);
    assert.match(svg, /aria-hidden="true"/);
    assert.match(svg, /<path /);
  }

  const names = ['wallet', 'file-check'];
  const elements = names.map((name) => {
    const attributes = [
      { name: 'class', value: 'ic billing-stat-icon' },
      { name: 'data-icon', value: name },
      { name: 'aria-label', value: name === 'wallet' ? 'Chiffre d’affaires' : 'Factures payées' }
    ];
    const values = Object.fromEntries(attributes.map(({ name: key, value }) => [key, value]));
    return {
      attributes,
      getAttribute(name) {
        return values[name] ?? null;
      },
      replacement: null,
      replaceWith(node) {
        this.replacement = node;
      }
    };
  });

  sandboxWindow.hydrateIcons({
    querySelectorAll(selector) {
      assert.equal(selector, 'i[data-icon]');
      return elements;
    }
  });

  for (const element of elements) {
    assert.ok(element.replacement, 'Chaque icône statique doit être remplacée par un SVG.');
    assert.match(element.replacement.attributes.class, /^icon ic billing-stat-icon$/);
    assert.equal(element.replacement.attributes['aria-label'], element.getAttribute('aria-label'));
    assert.equal(element.replacement.attributes['data-icon'], undefined,
      'L’attribut de pilotage data-icon ne doit pas être reporté sur le SVG final.');
  }

  assert.deepEqual(warnings, [], 'Aucune icône valide ne doit produire un avertissement.');
});
