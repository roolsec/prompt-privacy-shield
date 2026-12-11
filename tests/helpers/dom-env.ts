type EventListenerEntry = {
  listener: EventListenerOrEventListenerObject;
  capture: boolean;
};

export interface MockRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

const DEFAULT_RECT: MockRect = {
  left: 0,
  top: 0,
  right: 120,
  bottom: 32,
  width: 120,
  height: 32,
};

const ZERO_RECT: MockRect = {
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
};

const rectOverrides = new WeakMap<object, MockRect>();

export function setMockRect(el: object, rect: Partial<MockRect>): void {
  const width = rect.width ?? (rect.right !== undefined && rect.left !== undefined ? rect.right - rect.left : DEFAULT_RECT.width);
  const height = rect.height ?? (rect.bottom !== undefined && rect.top !== undefined ? rect.bottom - rect.top : DEFAULT_RECT.height);
  const left = rect.left ?? 0;
  const top = rect.top ?? 0;
  rectOverrides.set(el, {
    left,
    top,
    right: rect.right ?? left + width,
    bottom: rect.bottom ?? top + height,
    width,
    height,
  });
}

export interface MockEventInit {
  bubbles?: boolean;
  cancelable?: boolean;
  isTrusted?: boolean;
  composedPath?: EventTarget[];
}

export class MockEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  isTrusted: boolean;
  defaultPrevented = false;
  cancelBubble = false;
  immediateStopped = false;
  target: EventTarget | null = null;
  currentTarget: EventTarget | null = null;
  private readonly customPath: EventTarget[] | undefined;

  constructor(type: string, init: MockEventInit = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? false;
    this.cancelable = init.cancelable ?? false;
    this.isTrusted = init.isTrusted ?? true;
    this.customPath = init.composedPath;
  }

  preventDefault(): void {
    if (this.cancelable) {
      this.defaultPrevented = true;
    }
  }

  stopPropagation(): void {
    this.cancelBubble = true;
  }

  stopImmediatePropagation(): void {
    this.cancelBubble = true;
    this.immediateStopped = true;
  }

  composedPath(): EventTarget[] {
    if (this.customPath) return [...this.customPath];
    const path: EventTarget[] = [];
    let cur: unknown = this.target;
    while (cur && typeof cur === "object") {
      path.push(cur as EventTarget);
      if ("parentNode" in cur && (cur as { parentNode: unknown }).parentNode) {
        cur = (cur as { parentNode: unknown }).parentNode;
      } else if ("host" in cur && (cur as { host: unknown }).host) {
        cur = (cur as { host: unknown }).host;
      } else {
        cur = null;
      }
    }
    if (activeDocument && !path.includes(activeDocument as unknown as EventTarget)) {
      path.push(activeDocument as unknown as EventTarget);
    }
    if (activeWindow && !path.includes(activeWindow as unknown as EventTarget)) {
      path.push(activeWindow as unknown as EventTarget);
    }
    return path;
  }
}

export interface MockKeyboardEventInit extends MockEventInit {
  key?: string;
  code?: string;
  keyCode?: number;
  which?: number;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
}

export class MockKeyboardEvent extends MockEvent {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly which: number;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;

  constructor(type: string, init: MockKeyboardEventInit = {}) {
    super(type, init);
    this.key = init.key ?? "";
    this.code = init.code ?? "";
    this.keyCode = init.keyCode ?? 0;
    this.which = init.which ?? this.keyCode;
    this.shiftKey = init.shiftKey ?? false;
    this.altKey = init.altKey ?? false;
    this.ctrlKey = init.ctrlKey ?? false;
    this.metaKey = init.metaKey ?? false;
    this.isComposing = init.isComposing ?? false;
  }
}

export interface MockMouseEventInit extends MockEventInit {
  button?: number;
  clientX?: number;
  clientY?: number;
}

export class MockMouseEvent extends MockEvent {
  readonly button: number;
  readonly clientX: number;
  readonly clientY: number;

  constructor(type: string, init: MockMouseEventInit = {}) {
    super(type, init);
    this.button = init.button ?? 0;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
  }
}

export interface MockInputEventInit extends MockEventInit {
  inputType?: string;
  data?: string | null;
}

export class MockInputEvent extends MockEvent {
  readonly inputType: string;
  readonly data: string | null;

  constructor(type: string, init: MockInputEventInit = {}) {
    super(type, init);
    this.inputType = init.inputType ?? "";
    this.data = init.data ?? null;
  }
}

function normalizeCapture(options?: boolean | AddEventListenerOptions): boolean {
  if (typeof options === "boolean") return options;
  return options?.capture ?? false;
}

function invokeListener(entry: EventListenerEntry, target: EventTarget, ev: MockEvent): void {
  ev.currentTarget = target;
  if (typeof entry.listener === "function") {
    entry.listener.call(target, ev as unknown as Event);
  } else {
    entry.listener.handleEvent(ev as unknown as Event);
  }
}

export class MockEventTarget {
  private readonly listeners = new Map<string, EventListenerEntry[]>();

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions
  ): void {
    if (!listener) return;
    const capture = normalizeCapture(options);
    const list = this.listeners.get(type) ?? [];
    if (!list.some((e) => e.listener === listener && e.capture === capture)) {
      list.push({ listener, capture });
      this.listeners.set(type, list);
    }
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions
  ): void {
    if (!listener) return;
    const capture = normalizeCapture(options);
    const list = this.listeners.get(type);
    if (!list) return;
    const next = list.filter((e) => !(e.listener === listener && e.capture === capture));
    if (next.length === 0) {
      this.listeners.delete(type);
    } else {
      this.listeners.set(type, next);
    }
  }

  getListenerCount(type?: string): number {
    if (type !== undefined) {
      return this.listeners.get(type)?.length ?? 0;
    }
    let total = 0;
    for (const list of this.listeners.values()) {
      total += list.length;
    }
    return total;
  }

  private getPropagationTargets(): MockEventTarget[] {
    const chain: MockEventTarget[] = [];
    let cur: unknown = this;
    while (cur instanceof MockEventTarget) {
      chain.push(cur);
      if (cur instanceof MockNode) {
        if (cur.parentNode) {
          cur = cur.parentNode;
        } else if (cur instanceof MockShadowRoot) {
          cur = cur.host;
        } else if (cur !== activeDocument) {
          cur = null;
        } else {
          cur = null;
        }
      } else {
        cur = null;
      }
    }
    if (this instanceof MockNode && this.isConnected) {
      if (activeDocument && !chain.includes(activeDocument)) {
        chain.push(activeDocument);
      }
      if (activeWindow && !chain.includes(activeWindow)) {
        chain.push(activeWindow);
      }
    } else if ((this as unknown) === activeDocument && activeWindow && !chain.includes(activeWindow)) {
      chain.push(activeWindow);
    }
    return chain;
  }

  dispatchEvent(ev: Event): boolean {
    const mockEv = ev as unknown as MockEvent;
    mockEv.target = this as unknown as EventTarget;
    const chain = this.getPropagationTargets();

    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const node = chain[i];
      if (!node) continue;
      const list = [...(node.listeners.get(mockEv.type) ?? [])];
      for (const entry of list) {
        if (entry.capture) {
          invokeListener(entry, node as unknown as EventTarget, mockEv);
          if (mockEv.immediateStopped) return !mockEv.defaultPrevented;
        }
      }
      if (mockEv.cancelBubble) return !mockEv.defaultPrevented;
    }

    for (let i = 0; i < chain.length; i += 1) {
      if (i > 0 && !mockEv.bubbles) break;
      const node = chain[i];
      if (!node) continue;
      const list = [...(node.listeners.get(mockEv.type) ?? [])];
      for (const entry of list) {
        if (!entry.capture) {
          invokeListener(entry, node as unknown as EventTarget, mockEv);
          if (mockEv.immediateStopped) return !mockEv.defaultPrevented;
        }
      }
      if (mockEv.cancelBubble) break;
    }

    return !mockEv.defaultPrevented;
  }
}

export class MockNode extends MockEventTarget {
  parentNode: MockNode | null = null;
  readonly childNodes: MockNode[] = [];
  nodeType = 1;

  get parentElement(): MockElement | null {
    return this.parentNode instanceof MockElement ? this.parentNode : null;
  }

  get firstChild(): MockNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): MockNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get isConnected(): boolean {
    let cur: MockNode | null = this;
    while (cur) {
      if (cur === activeDocument) return true;
      if (cur.parentNode) {
        cur = cur.parentNode;
      } else if (cur instanceof MockShadowRoot) {
        cur = cur.host;
      } else {
        return false;
      }
    }
    return false;
  }

  getRootNode(): MockNode {
    let cur: MockNode = this;
    while (cur.parentNode) {
      cur = cur.parentNode;
    }
    return cur;
  }

  contains(other: Node | null): boolean {
    if (!other) return false;
    let cur: MockNode | null = other as unknown as MockNode;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  appendChild<T extends MockNode>(child: T): T {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  append(...nodes: Array<MockNode | string>): void {
    for (const item of nodes) {
      if (typeof item === "string") {
        this.appendChild(new MockText(item));
      } else {
        this.appendChild(item);
      }
    }
  }

  removeChild<T extends MockNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove(): void {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }

  get textContent(): string | null {
    let out = "";
    for (const child of this.childNodes) {
      out += child.textContent ?? "";
    }
    return out;
  }

  set textContent(val: string | null) {
    while (this.childNodes.length > 0) {
      const c = this.childNodes[0];
      if (c) this.removeChild(c);
    }
    if (val !== null && val !== "") {
      this.appendChild(new MockText(val));
    }
  }
}

export class MockText extends MockNode {
  data: string;

  constructor(data = "") {
    super();
    this.nodeType = 3;
    this.data = data;
  }

  override get textContent(): string | null {
    return this.data;
  }

  override set textContent(val: string | null) {
    this.data = val ?? "";
  }
}

class MockClassList {
  constructor(private readonly el: MockElement) {}

  private getTokens(): string[] {
    const raw = this.el.getAttribute("class") ?? "";
    return raw.trim() ? raw.trim().split(/\s+/) : [];
  }

  private setTokens(tokens: string[]): void {
    if (tokens.length === 0) {
      this.el.removeAttribute("class");
    } else {
      this.el.setAttribute("class", tokens.join(" "));
    }
  }

  add(...names: string[]): void {
    const tokens = this.getTokens();
    for (const name of names) {
      if (name && !tokens.includes(name)) tokens.push(name);
    }
    this.setTokens(tokens);
  }

  remove(...names: string[]): void {
    const removeSet = new Set(names);
    this.setTokens(this.getTokens().filter((t) => !removeSet.has(t)));
  }

  contains(name: string): boolean {
    return this.getTokens().includes(name);
  }
}

function splitSelectorGroup(selector: string): string[] {
  const out: string[] = [];
  let bracketDepth = 0;
  let parenDepth = 0;
  let quote: string | null = null;
  let start = 0;

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) {
      if (ch === quote && selector[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === "," && bracketDepth === 0 && parenDepth === 0) {
      const part = selector.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const tail = selector.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function matchesSimpleCompound(el: MockElement, compound: string): boolean {
  if (compound === "*") return true;

  let rest = compound.trim();
  const notMatches: string[] = [];
  rest = rest.replace(/:not\(([^()]+)\)/g, (_, inner: string) => {
    notMatches.push(inner.trim());
    return "";
  });

  for (const neg of notMatches) {
    if (matchesSimpleCompound(el, neg)) return false;
  }

  const attrMatches: string[] = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, inner: string) => {
    attrMatches.push(inner.trim());
    return "";
  });

  for (const attrExpr of attrMatches) {
    const opMatch = /^([a-zA-Z0-9_-]+)\s*(\*=|=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))(?:\s+([iI]))?$/.exec(attrExpr);
    if (opMatch) {
      const attrName = opMatch[1] ?? "";
      const op = opMatch[2] ?? "=";
      const expected = opMatch[3] ?? opMatch[4] ?? opMatch[5] ?? "";
      const caseInsensitive = Boolean(opMatch[6]);
      const actual = el.getAttribute(attrName);
      if (actual === null) return false;
      if (op === "=") {
        if (caseInsensitive) {
          if (actual.toLowerCase() !== expected.toLowerCase()) return false;
        } else if (actual !== expected) {
          return false;
        }
      } else if (op === "*=") {
        if (caseInsensitive) {
          if (!actual.toLowerCase().includes(expected.toLowerCase())) return false;
        } else if (!actual.includes(expected)) {
          return false;
        }
      }
    } else {
      if (!el.hasAttribute(attrExpr)) return false;
    }
  }

  const classMatches: string[] = [];
  rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_, cls: string) => {
    classMatches.push(cls);
    return "";
  });
  for (const cls of classMatches) {
    if (!el.classList.contains(cls)) return false;
  }

  const idMatches: string[] = [];
  rest = rest.replace(/#([a-zA-Z0-9_-]+)/g, (_, id: string) => {
    idMatches.push(id);
    return "";
  });
  for (const id of idMatches) {
    if (el.id !== id) return false;
  }

  const tag = rest.trim();
  if (tag && tag !== "*" && el.tagName.toLowerCase() !== tag.toLowerCase()) {
    return false;
  }
  return true;
}

function matchesSelector(el: MockElement, selector: string): boolean {
  const groups = splitSelectorGroup(selector);
  for (const group of groups) {
    const parts = group.trim().split(/\s+/);
    const last = parts[parts.length - 1];
    if (!last || !matchesSimpleCompound(el, last)) continue;
    if (parts.length === 1) return true;

    let cur: MockElement | null = el.parentElement;
    let idx = parts.length - 2;
    while (cur && idx >= 0) {
      const part = parts[idx];
      if (part && matchesSimpleCompound(cur, part)) {
        idx -= 1;
      }
      cur = cur.parentElement;
    }
    if (idx < 0) return true;
  }
  return false;
}

function collectMatchingDescendants(
  root: MockNode,
  selector: string,
  out: MockElement[]
): void {
  for (const child of root.childNodes) {
    if (child instanceof MockElement) {
      if (matchesSelector(child, selector)) {
        out.push(child);
      }
      collectMatchingDescendants(child, selector, out);
    }
  }
}

export class MockElement extends MockNode {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  readonly classList: MockClassList;
  private _shadowRoot: MockShadowRoot | null = null;
  private _shadowMode: "open" | "closed" | null = null;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    this.classList = new MockClassList(this);
  }

  get children(): MockElement[] {
    return this.childNodes.filter((n): n is MockElement => n instanceof MockElement);
  }

  get shadowRoot(): MockShadowRoot | null {
    return this._shadowMode === "open" ? this._shadowRoot : null;
  }

  attachShadow(init: ShadowRootInit): MockShadowRoot {
    const sr = new MockShadowRoot(this, init.mode);
    this._shadowRoot = sr;
    this._shadowMode = init.mode;
    return sr;
  }

  get id(): string {
    return this.getAttribute("id") ?? "";
  }

  set id(val: string) {
    this.setAttribute("id", val);
  }

  get className(): string {
    return this.getAttribute("class") ?? "";
  }

  set className(val: string) {
    if (val) this.setAttribute("class", val);
    else this.removeAttribute("class");
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name.toLowerCase(), String(value));
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name.toLowerCase());
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name.toLowerCase());
  }

  matches(selector: string): boolean {
    return matchesSelector(this, selector);
  }

  closest<T extends Element = HTMLElement>(selector: string): T | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (matchesSelector(cur, selector)) {
        return cur as unknown as T;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector<T extends Element = HTMLElement>(selector: string): T | null {
    const all = this.querySelectorAll<T>(selector);
    return all[0] ?? null;
  }

  querySelectorAll<T extends Element = HTMLElement>(selector: string): T[] {
    const out: MockElement[] = [];
    collectMatchingDescendants(this, selector, out);
    return out as unknown as T[];
  }

  getBoundingClientRect(): DOMRect {
    const rect = rectOverrides.get(this) ?? (this.isConnected ? DEFAULT_RECT : ZERO_RECT);
    return {
      ...rect,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    };
  }
}

export class MockHTMLElement extends MockElement {
  tabIndex = 0;

  get isContentEditable(): boolean {
    const attr = this.getAttribute("contenteditable");
    return attr === "true" || attr === "";
  }

  get innerText(): string {
    return this.textContent ?? "";
  }

  set innerText(val: string) {
    this.textContent = val;
  }

  get title(): string {
    return this.getAttribute("title") ?? "";
  }

  set title(val: string) {
    this.setAttribute("title", val);
  }

  focus(): void {
    if (activeDocument) {
      activeDocument.activeElement = this as unknown as Element;
    }
  }

  click(): void {
    if (
      (this instanceof MockHTMLButtonElement || this instanceof MockHTMLInputElement) &&
      this.disabled
    ) {
      return;
    }
    this.dispatchEvent(
      new MockMouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        isTrusted: false,
      }) as unknown as Event
    );
  }
}

export class MockHTMLDivElement extends MockHTMLElement {
  constructor() {
    super("div");
  }
}

export class MockHTMLSpanElement extends MockHTMLElement {
  constructor() {
    super("span");
  }
}

export class MockHTMLHeadingElement extends MockHTMLElement {
  constructor(tag = "h1") {
    super(tag);
  }
}

export class MockHTMLLabelElement extends MockHTMLElement {
  constructor() {
    super("label");
  }
}

export class MockHTMLParagraphElement extends MockHTMLElement {
  constructor() {
    super("p");
  }
}

export class MockHTMLStyleElement extends MockHTMLElement {
  constructor() {
    super("style");
  }
}

export class MockHTMLFormElement extends MockHTMLElement {
  constructor() {
    super("form");
  }
}

export class MockHTMLTextAreaElement extends MockHTMLElement {
  private _value = "";
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;

  constructor() {
    super("textarea");
  }

  get value(): string {
    return this._value;
  }

  set value(val: string) {
    this._value = String(val);
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }

  set disabled(val: boolean) {
    if (val) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }

  get readOnly(): boolean {
    return this.hasAttribute("readonly");
  }

  set readOnly(val: boolean) {
    if (val) this.setAttribute("readonly", "");
    else this.removeAttribute("readonly");
  }

  get name(): string {
    return this.getAttribute("name") ?? "";
  }

  set name(val: string) {
    this.setAttribute("name", val);
  }

  get placeholder(): string {
    return this.getAttribute("placeholder") ?? "";
  }

  set placeholder(val: string) {
    this.setAttribute("placeholder", val);
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

export class MockHTMLInputElement extends MockHTMLElement {
  private _value = "";
  checked = false;
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;

  constructor() {
    super("input");
  }

  get type(): string {
    return this.getAttribute("type") ?? "text";
  }

  set type(val: string) {
    this.setAttribute("type", val);
  }

  get value(): string {
    return this._value;
  }

  set value(val: string) {
    this._value = String(val);
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }

  set disabled(val: boolean) {
    if (val) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }

  get readOnly(): boolean {
    return this.hasAttribute("readonly");
  }

  set readOnly(val: boolean) {
    if (val) this.setAttribute("readonly", "");
    else this.removeAttribute("readonly");
  }

  get name(): string {
    return this.getAttribute("name") ?? "";
  }

  set name(val: string) {
    this.setAttribute("name", val);
  }

  get placeholder(): string {
    return this.getAttribute("placeholder") ?? "";
  }

  set placeholder(val: string) {
    this.setAttribute("placeholder", val);
  }

  get min(): string {
    return this.getAttribute("min") ?? "";
  }

  set min(val: string) {
    this.setAttribute("min", val);
  }

  get max(): string {
    return this.getAttribute("max") ?? "";
  }

  set max(val: string) {
    this.setAttribute("max", val);
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

export class MockHTMLButtonElement extends MockHTMLElement {
  constructor() {
    super("button");
  }

  get type(): string {
    return this.getAttribute("type") ?? "submit";
  }

  set type(val: string) {
    this.setAttribute("type", val);
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }

  set disabled(val: boolean) {
    if (val) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }
}

export class MockHTMLOptionElement extends MockHTMLElement {
  selected = false;

  constructor() {
    super("option");
  }

  get value(): string {
    return this.getAttribute("value") ?? (this.textContent ?? "");
  }

  set value(val: string) {
    this.setAttribute("value", val);
  }
}

export class MockHTMLSelectElement extends MockHTMLElement {
  private _value = "";

  constructor() {
    super("select");
  }

  get value(): string {
    const opts = this.children.filter(
      (c): c is MockHTMLOptionElement => c instanceof MockHTMLOptionElement
    );
    const selected = opts.find((o) => o.selected);
    if (selected) return selected.value;
    return this._value || opts[0]?.value || "";
  }

  set value(val: string) {
    this._value = val;
    for (const child of this.children) {
      if (child instanceof MockHTMLOptionElement) {
        child.selected = child.value === val;
      }
    }
  }
}

export class MockSVGElement extends MockElement {
  constructor(tag = "svg") {
    super(tag);
  }
}

export class MockSVGSVGElement extends MockSVGElement {
  constructor() {
    super("svg");
  }
}

export class MockSVGPathElement extends MockSVGElement {
  constructor() {
    super("path");
  }
}

export class MockSVGCircleElement extends MockSVGElement {
  constructor() {
    super("circle");
  }
}

export class MockShadowRoot extends MockNode {
  readonly host: MockElement;
  readonly mode: "open" | "closed";

  constructor(host: MockElement, mode: "open" | "closed") {
    super();
    this.host = host;
    this.mode = mode;
    this.nodeType = 11;
  }

  querySelector<T extends Element = HTMLElement>(selector: string): T | null {
    const all = this.querySelectorAll<T>(selector);
    return all[0] ?? null;
  }

  querySelectorAll<T extends Element = HTMLElement>(selector: string): T[] {
    const out: MockElement[] = [];
    collectMatchingDescendants(this, selector, out);
    return out as unknown as T[];
  }
}

export class MockRange {
  startContainer: MockNode | null = null;
  startOffset = 0;
  endContainer: MockNode | null = null;
  endOffset = 0;
  commonAncestorContainer: MockNode | null = null;

  selectNodeContents(node: Node): void {
    const mockNode = node as unknown as MockNode;
    this.startContainer = mockNode;
    this.endContainer = mockNode;
    this.commonAncestorContainer = mockNode;
    this.startOffset = 0;
    this.endOffset = mockNode.childNodes.length;
  }

  setStart(node: Node, offset: number): void {
    this.startContainer = node as unknown as MockNode;
    this.startOffset = offset;
    this.commonAncestorContainer = this.startContainer;
  }

  setEnd(node: Node, offset: number): void {
    this.endContainer = node as unknown as MockNode;
    this.endOffset = offset;
  }
}

class MockSelection {
  private ranges: MockRange[] = [];

  get rangeCount(): number {
    return this.ranges.length;
  }

  get isCollapsed(): boolean {
    if (this.ranges.length === 0) return true;
    const r = this.ranges[0];
    if (!r) return true;
    return r.startContainer === r.endContainer && r.startOffset === r.endOffset;
  }

  getRangeAt(index: number): Range {
    const r = this.ranges[index];
    if (!r) throw new Error(`Range index ${index} out of bounds`);
    return r as unknown as Range;
  }

  removeAllRanges(): void {
    this.ranges = [];
  }

  addRange(range: Range): void {
    this.ranges.push(range as unknown as MockRange);
  }

  toString(): string {
    return "";
  }
}

class MockTreeWalker {
  private readonly nodes: MockNode[] = [];
  private index = -1;

  constructor(root: MockNode, whatToShow: number) {
    const showText = (whatToShow & 4) !== 0;
    const walk = (node: MockNode): void => {
      for (const child of node.childNodes) {
        if (child instanceof MockText) {
          if (showText) this.nodes.push(child);
        } else {
          if (whatToShow === 0xffffffff) this.nodes.push(child);
          walk(child);
        }
      }
    };
    walk(root);
  }

  nextNode(): Node | null {
    this.index += 1;
    return (this.nodes[this.index] ?? null) as unknown as Node | null;
  }
}

export class MockDocument extends MockNode {
  readonly documentElement: MockHTMLElement;
  readonly head: MockHTMLElement;
  readonly body: MockHTMLElement;
  activeElement: Element | null = null;

  constructor() {
    super();
    this.nodeType = 9;
    this.documentElement = new MockHTMLElement("html");
    this.head = new MockHTMLElement("head");
    this.body = new MockHTMLElement("body");
    this.documentElement.append(this.head, this.body);
    this.appendChild(this.documentElement);
  }

  createElement(tagName: string): MockHTMLElement {
    switch (tagName.toLowerCase()) {
      case "div":
        return new MockHTMLDivElement();
      case "span":
        return new MockHTMLSpanElement();
      case "h1":
        return new MockHTMLHeadingElement("h1");
      case "label":
        return new MockHTMLLabelElement();
      case "p":
        return new MockHTMLParagraphElement();
      case "textarea":
        return new MockHTMLTextAreaElement();
      case "input":
        return new MockHTMLInputElement();
      case "button":
        return new MockHTMLButtonElement();
      case "select":
        return new MockHTMLSelectElement();
      case "option":
        return new MockHTMLOptionElement();
      case "form":
        return new MockHTMLFormElement();
      case "style":
        return new MockHTMLStyleElement();
      default:
        return new MockHTMLElement(tagName);
    }
  }

  createElementNS(ns: string, tagName: string): MockElement {
    if (ns === "http://www.w3.org/2000/svg") {
      switch (tagName.toLowerCase()) {
        case "svg":
          return new MockSVGSVGElement();
        case "path":
          return new MockSVGPathElement();
        case "circle":
          return new MockSVGCircleElement();
        default:
          return new MockSVGElement(tagName);
      }
    }
    return this.createElement(tagName);
  }

  createTextNode(text: string): MockText {
    return new MockText(text);
  }

  createRange(): Range {
    return new MockRange() as unknown as Range;
  }

  createTreeWalker(root: Node, whatToShow = 0xffffffff): TreeWalker {
    return new MockTreeWalker(
      root as unknown as MockNode,
      whatToShow
    ) as unknown as TreeWalker;
  }

  getElementById(id: string): Element | null {
    return this.querySelector(`#${id}`);
  }

  querySelector<T extends Element = HTMLElement>(selector: string): T | null {
    return this.documentElement.querySelector<T>(selector);
  }

  querySelectorAll<T extends Element = HTMLElement>(selector: string): T[] {
    return this.documentElement.querySelectorAll<T>(selector);
  }

  execCommand(_commandId: string, _showUI?: boolean, _value?: string): boolean {
    return false;
  }
}

export class MockWindow extends MockEventTarget {
  innerWidth = 1280;
  innerHeight = 800;
  location = {
    href: "https://chat.example.com/c/test-dialog",
    origin: "https://chat.example.com",
  };
  confirmImpl: (message?: string) => boolean = () => true;
  private readonly selection = new MockSelection();

  confirm(message?: string): boolean {
    return this.confirmImpl(message);
  }

  getComputedStyle(el: Element): CSSStyleDeclaration {
    const mockEl = el as unknown as MockElement;
    return {
      display: mockEl.style.display || "block",
      visibility: mockEl.style.visibility || "visible",
    } as unknown as CSSStyleDeclaration;
  }

  getSelection(): Selection {
    return this.selection as unknown as Selection;
  }

  private readonly activeTimeouts = new Set<ReturnType<typeof globalThis.setTimeout>>();
  private readonly activeIntervals = new Set<ReturnType<typeof globalThis.setInterval>>();

  setTimeout = (
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): number => {
    const id = globalThis.setTimeout(() => {
      this.activeTimeouts.delete(id);
      if (typeof handler === "function") {
        (handler as (...a: unknown[]) => void)(...args);
      }
    }, timeout);
    this.activeTimeouts.add(id);
    return id as unknown as number;
  };

  clearTimeout = (id?: number): void => {
    if (id === undefined) return;
    const handle = id as unknown as ReturnType<typeof globalThis.setTimeout>;
    this.activeTimeouts.delete(handle);
    globalThis.clearTimeout(handle);
  };

  setInterval = (
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): number => {
    const id = globalThis.setInterval(() => {
      if (typeof handler === "function") {
        (handler as (...a: unknown[]) => void)(...args);
      }
    }, timeout);
    this.activeIntervals.add(id);
    return id as unknown as number;
  };

  clearInterval = (id?: number): void => {
    if (id === undefined) return;
    const handle = id as unknown as ReturnType<typeof globalThis.setInterval>;
    this.activeIntervals.delete(handle);
    globalThis.clearInterval(handle);
  };

  clearAllTimers(): void {
    for (const id of this.activeTimeouts) {
      globalThis.clearTimeout(id);
    }
    this.activeTimeouts.clear();
    for (const id of this.activeIntervals) {
      globalThis.clearInterval(id);
    }
    this.activeIntervals.clear();
  }
}

class MockMutationObserver {
  constructor(_callback: MutationCallback) {}
  observe(_target: Node, _options?: MutationObserverInit): void {}
  disconnect(): void {}
  takeRecords(): MutationRecord[] {
    return [];
  }
}

export interface MockChromeControls {
  runtimeSendMessage: (message: unknown) => Promise<unknown>;
  tabsQuery: (queryInfo: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>;
  permissionsGetAll: () => Promise<chrome.permissions.Permissions>;
  permissionsRequest: (perms: chrome.permissions.Permissions) => Promise<boolean>;
  permissionsRemove: (perms: chrome.permissions.Permissions) => Promise<boolean>;
  scriptingRegister: (scripts: chrome.scripting.RegisteredContentScript[]) => Promise<void>;
  scriptingUnregister: (filter?: chrome.scripting.ContentScriptFilter) => Promise<void>;
  emitStorageChanged: (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => void;
  emitRuntimeMessage: (message: unknown) => void;
}

export interface DomEnv {
  window: MockWindow;
  document: MockDocument;
  chrome: MockChromeControls;
  clipboardWrites: string[];
  setClipboardFail: (fail: boolean) => void;
  teardown: () => void;
}

let activeWindow: MockWindow | null = null;
let activeDocument: MockDocument | null = null;

const GLOBAL_KEYS = [
  "window",
  "document",
  "navigator",
  "Node",
  "Text",
  "Element",
  "HTMLElement",
  "HTMLDivElement",
  "HTMLSpanElement",
  "HTMLHeadingElement",
  "HTMLLabelElement",
  "HTMLParagraphElement",
  "HTMLStyleElement",
  "HTMLFormElement",
  "HTMLTextAreaElement",
  "HTMLInputElement",
  "HTMLButtonElement",
  "HTMLSelectElement",
  "HTMLOptionElement",
  "SVGElement",
  "SVGSVGElement",
  "SVGPathElement",
  "SVGCircleElement",
  "ShadowRoot",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "InputEvent",
  "NodeFilter",
  "MutationObserver",
  "chrome",
] as const;

export function installDomEnv(): DomEnv {
  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const key of GLOBAL_KEYS) {
    prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  const win = new MockWindow();
  const doc = new MockDocument();
  activeWindow = win;
  activeDocument = doc;

  const storageListeners = new Set<
    (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
  >();
  const runtimeListeners = new Set<(message: unknown) => void>();

  const controls: MockChromeControls = {
    runtimeSendMessage: async () => ({ ok: true, data: {} }),
    tabsQuery: async () => [{ id: 1, url: win.location.href } as chrome.tabs.Tab],
    permissionsGetAll: async () => ({ origins: [] }),
    permissionsRequest: async () => true,
    permissionsRemove: async () => true,
    scriptingRegister: async () => {},
    scriptingUnregister: async () => {},
    emitStorageChanged: (changes, areaName) => {
      for (const listener of storageListeners) {
        listener(changes, areaName);
      }
    },
    emitRuntimeMessage: (message) => {
      for (const listener of runtimeListeners) {
        listener(message);
      }
    },
  };

  const chromeMock = {
    runtime: {
      sendMessage: (message: unknown) => controls.runtimeSendMessage(message),
      onMessage: {
        addListener: (fn: (message: unknown) => void) => {
          runtimeListeners.add(fn);
        },
        removeListener: (fn: (message: unknown) => void) => {
          runtimeListeners.delete(fn);
        },
      },
    },
    storage: {
      onChanged: {
        addListener: (
          fn: (
            changes: Record<string, chrome.storage.StorageChange>,
            areaName: string
          ) => void
        ) => {
          storageListeners.add(fn);
        },
        removeListener: (
          fn: (
            changes: Record<string, chrome.storage.StorageChange>,
            areaName: string
          ) => void
        ) => {
          storageListeners.delete(fn);
        },
      },
    },
    tabs: {
      query: (queryInfo: chrome.tabs.QueryInfo) => controls.tabsQuery(queryInfo),
    },
    permissions: {
      getAll: () => controls.permissionsGetAll(),
      request: (perms: chrome.permissions.Permissions) =>
        controls.permissionsRequest(perms),
      remove: (perms: chrome.permissions.Permissions) =>
        controls.permissionsRemove(perms),
    },
    scripting: {
      registerContentScripts: (scripts: chrome.scripting.RegisteredContentScript[]) =>
        controls.scriptingRegister(scripts),
      unregisterContentScripts: (filter?: chrome.scripting.ContentScriptFilter) =>
        controls.scriptingUnregister(filter),
    },
  };

  const clipboardWrites: string[] = [];
  let clipboardFail = false;
  const navigatorMock = {
    clipboard: {
      writeText: async (text: string) => {
        if (clipboardFail) throw new Error("Clipboard write failed");
        clipboardWrites.push(text);
      },
    },
  };

  const assignments: Record<string, unknown> = {
    window: win,
    document: doc,
    navigator: navigatorMock,
    Node: MockNode,
    Text: MockText,
    Element: MockElement,
    HTMLElement: MockHTMLElement,
    HTMLDivElement: MockHTMLDivElement,
    HTMLSpanElement: MockHTMLSpanElement,
    HTMLHeadingElement: MockHTMLHeadingElement,
    HTMLLabelElement: MockHTMLLabelElement,
    HTMLParagraphElement: MockHTMLParagraphElement,
    HTMLStyleElement: MockHTMLStyleElement,
    HTMLFormElement: MockHTMLFormElement,
    HTMLTextAreaElement: MockHTMLTextAreaElement,
    HTMLInputElement: MockHTMLInputElement,
    HTMLButtonElement: MockHTMLButtonElement,
    HTMLSelectElement: MockHTMLSelectElement,
    HTMLOptionElement: MockHTMLOptionElement,
    SVGElement: MockSVGElement,
    SVGSVGElement: MockSVGSVGElement,
    SVGPathElement: MockSVGPathElement,
    SVGCircleElement: MockSVGCircleElement,
    ShadowRoot: MockShadowRoot,
    Event: MockEvent,
    KeyboardEvent: MockKeyboardEvent,
    MouseEvent: MockMouseEvent,
    InputEvent: MockInputEvent,
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1, SHOW_ALL: 0xffffffff },
    MutationObserver: MockMutationObserver,
    chrome: chromeMock,
  };

  for (const [key, value] of Object.entries(assignments)) {
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  }

  return {
    window: win,
    document: doc,
    chrome: controls,
    clipboardWrites,
    setClipboardFail: (fail: boolean) => {
      clipboardFail = fail;
    },
    teardown: () => {
      win.clearAllTimers();
      activeWindow = null;
      activeDocument = null;
      for (const key of GLOBAL_KEYS) {
        const desc = prevDescriptors.get(key);
        if (desc) {
          Object.defineProperty(globalThis, key, desc);
        } else {
          Reflect.deleteProperty(globalThis, key);
        }
      }
    },
  };
}
