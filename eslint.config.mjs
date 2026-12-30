const browserGlobals = Object.fromEntries([
  'AbortController', 'Api', 'Audio', 'Blob', 'CSS', 'CanvasRenderingContext2D', 'Chart',
  'CustomEvent', 'DOMParser', 'Document', 'Element', 'Event', 'EventTarget', 'File',
  'FileReader', 'FormData', 'HTMLButtonElement', 'HTMLImageElement',
  'HTMLInputElement', 'HTMLElement', 'Image', 'Icon', 'IntersectionObserver',
  'io', 'KeyboardEvent', 'MouseEvent', 'MutationObserver', 'Node', 'NodeList',
  'ResizeObserver', 'SamaTheme', 'SVGElement', 'TextDecoder', 'TextEncoder',
  'URL', 'URLSearchParams', 'XMLHttpRequest', 'XMLSerializer',
  'addEventListener', 'alert', 'atob', 'btoa', 'cancelAnimationFrame',
  'clearInterval', 'clearTimeout', 'closeWorkspaceNotifications', 'confirm', 'console',
  'crypto', 'clearWorkspaceNotifications', 'devicePixelRatio', 'document',
  'escapeHtml', 'fetch', 'getComputedStyle', 'getSelection', 'history',
  'indexedDB', 'initials', 'innerHeight', 'innerWidth', 'localStorage', 'location',
  'matchMedia', 'navigator', 'performance', 'prompt', 'pushWorkspaceNotification',
  'requestAnimationFrame', 'requestIdleCallback', 'sessionStorage', 'setInterval',
  'setTimeout', 'showToast', 'toggleWorkspaceNotifications', 'window'
].map((name) => [name, 'readonly']));

const nodeGlobals = Object.fromEntries([
  '__dirname', '__filename', 'Buffer', 'URL', 'clearImmediate', 'clearInterval',
  'clearTimeout', 'console', 'exports', 'global', 'module', 'process', 'require',
  'setImmediate', 'setInterval', 'setTimeout'
].map((name) => [name, 'readonly']));

const correctnessRules = {
  'no-constant-binary-expression': 'error',
  'no-dupe-args': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-func-assign': 'error',
  'no-invalid-regexp': 'error',
  'no-irregular-whitespace': 'error',
  'no-obj-calls': 'error',
  'no-prototype-builtins': 'error',
  'no-self-assign': 'error',
  'no-sparse-arrays': 'error',
  'no-undef': 'error',
  'no-unexpected-multiline': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error'
};

export default [
  // Bibliothèques tierces minifiées : non analysées.
  { ignores: ['public/js/vendor/**'] },
  {
    files: ['eslint.config.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module'
    },
    rules: correctnessRules
  },
  {
    files: ['public/js/api.js', 'public/js/sidebar.js', 'public/js/workspace-modals.js', 'public/js/admin.js', 'public/js/visitor-analytics.js', 'public/js/theme.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: browserGlobals
    },
    rules: correctnessRules
  },
  {
    files: [
      'server/tests/visual/recette-visuelle.js',
      'server/tests/workspace-navigation.test.js',
      'server/tests/workspace-modal-accessibility.test.js'
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, ...browserGlobals }
    },
    rules: correctnessRules
  },

  {
    files: [
      'server/app.js',
      'server/config/monitoring.js',
      'server/utils/log-sanitizer.js',
      'server/tests/log-sanitizer.test.js',
      'server/config/db.js',
      'server/email-outbox.js',
      'server/routes/admin.js',
      'server/routes/analytics.js',
      'server/utils/sunupilot-analytics.js',
      'server/routes/professionnel.js',
      'server/routes/depenses.js',
      'server/routes/factures.js',
      'server/services/accounting-invoice-lifecycle.js',
      'server/tests/phases-2-4.test.js',
      'server/tests/factures.test.js',
      'server/tests/invoice-quota-paths.test.js',
      'server/tests/invoice-quota-registry-recovery.test.js',
      'server/tests/setup.js',
      'server/routes/clients.js',
      'server/routes/produits.js',
      'server/tests/client-history-protection.test.js',
      'server/tests/produits-delete.test.js',
      'server/tests/expense-accounting-protection.test.js',
      'server/tests/stock.test.js',
      'server/tests/company-group-ui.test.js',
      'server/tests/company-groups.test.js',
      'server/tests/invoice-quota-migration-v8.test.js',
      'server/tests/subscription-schema.test.js',
      'server/tests/schema-v21-upgrade-compatibility.test.js',
      'server/tests/optional-fields.test.js',
      'server/tests/paiements.test.js',
      'server/utils/google-account.js',
      'server/tests/google-account-concurrency.test.js',
      'server/tests/register-concurrency.test.js',
      'server/tests/sunupilot-admin.test.js'
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: {
        ...nodeGlobals,
        AbortController: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        fetch: 'readonly',
        structuredClone: 'readonly'
      }
    },
    rules: correctnessRules
  },
  {
    files: ['server/tests/facture-pdf.test.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, ...browserGlobals }
    },
    rules: correctnessRules
  },

  // --- Couverture élargie (audit du 4 décembre 2026) ---
  // Le serveur d'exécution est désormais linté en entier, avec no-undef :
  // une variable mal orthographiée doit être détectée avant la production.
  {
    files: ['server/**/*.js'],
    ignores: ['server/tests/**', 'server/node_modules/**'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: {
        ...nodeGlobals,
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        fetch: 'readonly',
        structuredClone: 'readonly'
      }
    },
    rules: correctnessRules
  },

  // Les tests et les scripts navigateur gardent les règles de correction
  // (clés dupliquées, code mort, expressions constantes...) mais désactivent
  // no-undef : ils utilisent des globals fournis par d'autres scripts de page
  // (fonctions inline, bibliothèques CDN) qu'ESLint ne peut pas résoudre
  // fichier par fichier sans maintenir une liste qui devient vite obsolète.
  {
    files: ['server/tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, ...browserGlobals }
    },
    rules: { ...correctnessRules, 'no-undef': 'off' }
  },
  {
    files: ['public/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: browserGlobals
    },
    rules: { ...correctnessRules, 'no-undef': 'off' }
  },
  // pdf.js exécute une partie de son code dans le navigateur Puppeteer :
  // les globales DOM y sont légitimes même si le fichier tourne sous Node.
  {
    files: ['server/utils/pdf.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, ...browserGlobals }
    },
    rules: correctnessRules
  }
];
