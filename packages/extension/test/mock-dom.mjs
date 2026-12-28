function splitSelectorList(selector) {
  const parts = [];
  let current = '';
  let quote = null;
  let bracketDepth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[') bracketDepth++;
    if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    if (ch === ',' && bracketDepth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitCombinators(selector) {
  const tokens = [];
  let current = '';
  let quote = null;
  let bracketDepth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[') bracketDepth++;
    if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    if (/\s/.test(ch) && bracketDepth === 0) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function matchesSimpleSelector(el, simple) {
  if (!el || el.nodeType !== 1) return false;
  let rest = simple.trim();
  if (!rest) return false;

  const tagMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(rest);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
    rest = rest.slice(tagMatch[1].length);
  }

  const tokenRe =
    /#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[([^\]=*^~|$]+)(?:(\*|\^|\$)?=(?:"([^"]*)"|'([^']*)'|([^\s\]]*))(?:\s+([iIsS]))?)?\]/g;
  let consumed = 0;
  let m;
  while ((m = tokenRe.exec(rest)) !== null) {
    if (m.index !== consumed) return false;
    consumed = tokenRe.lastIndex;
    if (m[1]) {
      if (el.id !== m[1]) return false;
    } else if (m[2]) {
      const classes = (el.className || '').split(/\s+/).filter(Boolean);
      if (!classes.includes(m[2])) return false;
    } else if (m[3]) {
      const attrName = m[3].trim();
      const op = m[4] || '';
      const rawVal = m[5] ?? m[6] ?? m[7];
      const caseInsensitive = (m[8] || '').toLowerCase() === 'i';
      const attrVal = el.getAttribute(attrName);
      if (rawVal === undefined) {
        if (!el.hasAttribute(attrName)) return false;
      } else {
        if (attrVal === null) return false;
        const lhs = caseInsensitive ? attrVal.toLowerCase() : attrVal;
        const rhs = caseInsensitive ? rawVal.toLowerCase() : rawVal;
        if (op === '*') {
          if (!lhs.includes(rhs)) return false;
        } else if (op === '^') {
          if (!lhs.startsWith(rhs)) return false;
        } else if (op === '$') {
          if (!lhs.endsWith(rhs)) return false;
        } else if (lhs !== rhs) {
          return false;
        }
      }
    }
  }
  return consumed === rest.length;
}

export function matchesSelector(el, selector) {
  const groups = splitSelectorList(selector);
  for (const group of groups) {
    const chain = splitCombinators(group);
    if (chain.length === 0) continue;
    if (!matchesSimpleSelector(el, chain[chain.length - 1])) continue;
    let curr = el.parentElement;
    let idx = chain.length - 2;
    while (idx >= 0 && curr) {
      if (matchesSimpleSelector(curr, chain[idx])) {
        idx--;
      }
      curr = curr.parentElement;
    }
    if (idx < 0) return true;
  }
  return false;
}

export class MockText {
  constructor(value) {
    this.nodeType = 3;
    this.textContent = value;
    this.parentElement = null;
  }
}

export class MockElement {
  constructor(tag, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attributes = new Map();
    this.style = {};
    this.dataset = {};
    this.parentElement = null;
    this.childNodes = [];
    this.isConnected = true;
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      this.attributes.set(k.toLowerCase(), v === true ? '' : String(v));
    }
    const styleAttr = this.attributes.get('style');
    if (styleAttr) {
      for (const decl of styleAttr.split(';')) {
        const colon = decl.indexOf(':');
        if (colon === -1) continue;
        const prop = decl.slice(0, colon).trim().toLowerCase();
        const val = decl.slice(colon + 1).trim();
        if (prop) this.style[prop] = val;
      }
    }
    for (const child of children) {
      this.appendChild(child);
    }
  }

  get id() {
    return this.attributes.get('id') ?? '';
  }

  get className() {
    return this.attributes.get('class') ?? '';
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  get nextSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.childNodes.indexOf(this);
    if (idx < 0 || idx + 1 >= this.parentElement.childNodes.length) return null;
    return this.parentElement.childNodes[idx + 1];
  }

  get textContent() {
    return this.childNodes.map((n) => n.textContent ?? '').join('');
  }

  set textContent(value) {
    this.childNodes = value ? [new MockText(String(value))] : [];
    if (this.childNodes[0]) this.childNodes[0].parentElement = this;
  }

  get innerText() {
    return this.textContent;
  }

  appendChild(child) {
    const node = typeof child === 'string' ? new MockText(child) : child;
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  insertBefore(newNode, referenceNode) {
    const node = typeof newNode === 'string' ? new MockText(newNode) : newNode;
    node.parentElement = this;
    if (!referenceNode) {
      this.childNodes.push(node);
      return node;
    }
    const idx = this.childNodes.indexOf(referenceNode);
    if (idx < 0) {
      this.childNodes.push(node);
    } else {
      this.childNodes.splice(idx, 0, node);
    }
    return node;
  }

  contains(other) {
    let curr = other;
    while (curr) {
      if (curr === this) return true;
      curr = curr.parentElement;
    }
    return false;
  }

  getAttribute(name) {
    const key = name.toLowerCase();
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name.toLowerCase());
  }

  setAttribute(name, value) {
    this.attributes.set(name.toLowerCase(), String(value));
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let curr = this;
    while (curr) {
      if (matchesSelector(curr, selector)) return curr;
      curr = curr.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (matchesSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

export const h = (tag, attrs, ...children) => new MockElement(tag, attrs, children);
