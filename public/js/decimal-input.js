(function exposeTvaParser(root) {
  'use strict';

  function parseTvaPercent(value) {
    const raw = String(value ?? '').trim();
    if (raw === '') return { valid: true, value: 0, error: '' };

    if (!/^\\d+(?:[.,]\\d{1,2})?$/.test(raw)) {
      return {
        valid: false,
        value: null,
        error: 'Saisissez un taux de TVA entre 0 et 100 %, avec au maximum deux décimales.'
      };
    }

    const parsed = Number(raw.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      return {
        valid: false,
        value: null,
        error: 'Le taux de TVA doit être compris entre 0 et 100 %.'
      };
    }

    return { valid: true, value: parsed, error: '' };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseTvaPercent };
  }
  if (root) root.parseTvaPercent = parseTvaPercent;
})(typeof globalThis !== 'undefined' ? globalThis : window);
