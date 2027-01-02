'use strict';

// DOM minimal pour les tests `node:test` de l'interface hors ligne.
// Il ne prétend pas remplacer un navigateur : il couvre uniquement les API utilisées par
// le bandeau `.offline-bar` et le panneau de paramètres (`createElement`, `textContent`,
// `innerHTML` simple sans script, attributs, événements cliquables et focus).

function createDocumentStub({ readyState = 'complete' } = {}) {
  let documentStub = null;
  let innerHTMLWrites = 0;

  class Element {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.listeners = new Map();
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.tabIndex = -1;
      this.id = '';
      this.className = '';
      this._text = '';
    }

    get classList() {
      const element = this;
      const tokens = () => element.className.split(/\s+/).filter(Boolean);
      return {
        add(...names) {
          const set = new Set(tokens());
          names.forEach((name) => set.add(String(name)));
          element.className = [...set].join(' ');
        },
        remove(...names) {
          const remove = new Set(names.map(String));
          element.className = tokens().filter((name) => !remove.has(name)).join(' ');
        },
        contains(name) {
          return tokens().includes(String(name));
        }
      };
    }

    get textContent() {
      return this._text + this.children.map((child) => child.textContent).join('');
    }

    set textContent(value) {
      this._text = value === null || value === undefined ? '' : String(value);
      this.children.forEach((child) => { child.parentNode = null; });
      this.children = [];
    }

    set innerHTML(value) {
      innerHTMLWrites += 1;
      this._text = '';
      this.children.forEach((child) => { child.parentNode = null; });
      this.children = [];
      parseHtmlInto(this, String(value === null || value === undefined ? '' : value));
    }

    get innerHTML() {
      return this._text;
    }

    setAttribute(name, value) {
      const key = String(name);
      const text = String(value);
      this.attributes.set(key, text);
      if (key === 'id') this.id = text;
      if (key === 'class') this.className = text;
      if (key === 'hidden') this.hidden = true;
      if (key === 'disabled') this.disabled = true;
      if (key === 'tabindex') this.tabIndex = Number(text);
      if (key.startsWith('data-')) {
        const camel = key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        this.dataset[camel] = text;
        this.dataset[key.slice(5)] = text;
      }
    }

    getAttribute(name) {
      const key = String(name);
      if (key === 'class') return this.className || null;
      if (key === 'id') return this.id || null;
      return this.attributes.has(key) ? this.attributes.get(key) : null;
    }

    hasAttribute(name) {
      return this.getAttribute(name) !== null;
    }

    removeAttribute(name) {
      const key = String(name);
      this.attributes.delete(key);
      if (key === 'hidden') this.hidden = false;
      if (key === 'disabled') this.disabled = false;
      if (key === 'id') this.id = '';
      if (key === 'class') this.className = '';
    }

    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) {
        const index = child.parentNode.children.indexOf(child);
        if (index >= 0) child.parentNode.children.splice(index, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    contains(node) {
      if (node === this) return true;
      return this.children.some((child) => child.contains(node));
    }

    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
    }

    removeEventListener(type, listener) {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter((entry) => entry !== listener));
    }

    dispatchEvent(event) {
      const listeners = this.listeners.get(event.type) || [];
      listeners.slice().forEach((listener) => listener.call(this, event));
      if (!event._stopped && this.parentNode) this.parentNode.dispatchEvent(event);
      return true;
    }

    click() {
      this.focus();
      const event = {
        type: 'click',
        target: this,
        currentTarget: this,
        preventDefault() {},
        stopPropagation() { event._stopped = true; }
      };
      this.dispatchEvent(event);
    }

    focus() {
      if (documentStub) documentStub.activeElement = this;
    }

    matches(selector) {
      try {
        const text = String(selector).trim();
        if (!text || text.includes(':') || text.includes(' ')) return false;
        let rest = text;
        const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
        if (tagMatch) {
          if (this.tagName !== tagMatch[0].toUpperCase()) return false;
          rest = rest.slice(tagMatch[0].length);
        }
        for (const match of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
          if (!this.classList.contains(match[1])) return false;
        }
        rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, '');
        const idMatch = rest.match(/#([a-zA-Z0-9_-]+)/);
        if (idMatch) {
          if (this.id !== idMatch[1]) return false;
          rest = rest.replace(idMatch[0], '');
        }
        for (const match of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
          const name = match[1].trim();
          const expected = match[2];
          let actual = null;
          if (name.startsWith('data-')) {
            const key = name.slice(5);
            const camel = key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
            if (Object.prototype.hasOwnProperty.call(this.dataset, camel)) actual = this.dataset[camel];
            else if (this.attributes.has(name)) actual = this.attributes.get(name);
          } else {
            actual = this.getAttribute(name);
          }
          if (actual === null || actual === undefined) return false;
          if (expected !== undefined && actual !== expected) return false;
        }
        return true;
      } catch (_) {
        return false;
      }
    }

    closest(selector) {
      let node = this;
      while (node) {
        if (node.matches && node.matches(selector)) return node;
        node = node.parentNode;
      }
      return null;
    }

    querySelectorAll(selector) {
      const result = [];
      const visit = (node) => {
        node.children.forEach((child) => {
          if (child.matches(selector)) result.push(child);
          visit(child);
        });
      };
      visit(this);
      return result;
    }

    querySelector(selector) {
      const all = this.querySelectorAll(selector);
      return all.length ? all[0] : null;
    }
  }

  function parseHtmlInto(parent, html) {
    const stack = [parent];
    const token = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+)/g;
    let match;
    while ((match = token.exec(html))) {
      const current = stack[stack.length - 1];
      if (match[4] !== undefined) {
        current._text += match[4];
        continue;
      }
      const closing = match[1] === '/';
      const tagName = match[2];
      if (closing) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      const element = documentStub.createElement(tagName);
      const attrText = match[3] || '';
      const attrRegex = /([a-zA-Z0-9:_-]+)(?:\s*=\s*"([^"]*)")?/g;
      let attr;
      while ((attr = attrRegex.exec(attrText))) {
        element.setAttribute(attr[1], attr[2] === undefined ? '' : attr[2]);
      }
      current.appendChild(element);
      if (!/\/\s*$/.test(attrText)) stack.push(element);
    }
  }

  const documentListeners = new Map();
  const body = new Element('body');

  documentStub = {
    readyState,
    hidden: false,
    activeElement: null,
    body,
    createElement(tagName) {
      return new Element(tagName);
    },
    addEventListener(type, listener) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(listener);
    },
    removeEventListener(type, listener) {
      const list = documentListeners.get(type) || [];
      documentListeners.set(type, list.filter((entry) => entry !== listener));
    },
    dispatchEvent(event) {
      const list = documentListeners.get(event.type) || [];
      list.slice().forEach((listener) => listener.call(documentStub, event));
      return true;
    },
    getElementById(id) {
      const wanted = String(id);
      let found = null;
      const visit = (node) => {
        if (found) return;
        if (node.id === wanted) { found = node; return; }
        node.children.forEach(visit);
      };
      visit(body);
      return found;
    },
    querySelectorAll(selector) {
      return body.querySelectorAll(selector);
    },
    querySelector(selector) {
      if (body.matches(selector)) return body;
      return body.querySelector(selector);
    },
    contains(node) {
      return node === documentStub || body.contains(node);
    },
    get innerHTMLWrites() {
      return innerHTMLWrites;
    }
  };

  return documentStub;
}

module.exports = { createDocumentStub };
