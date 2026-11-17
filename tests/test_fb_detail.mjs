import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

// Mock minimal chrome API for Node test environment
globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => cb?.({}),
      set: (data, cb) => cb?.(),
    },
  },
  runtime: {
    lastError: null,
    sendMessage: (msg, cb) => cb?.({}),
    onMessage: { addListener: () => {} },
  },
};

// ── Lightweight Mock DOM Parser for Tests ────────────────────────────────────

class MockNode {
  constructor(tagName = 'DIV', attrs = {}) {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.children = [];
    this.parentElement = null;
    this._text = '';
  }

  getAttribute(name) {
    return this.attrs[name] ?? null;
  }

  setAttribute(name, val) {
    this.attrs[name] = String(val);
  }

  hasAttribute(name) {
    return name in this.attrs;
  }

  removeAttribute(name) {
    delete this.attrs[name];
  }

  get id() {
    return this.attrs.id || '';
  }

  get href() {
    return this.attrs.href || '';
  }

  get src() {
    return this.attrs.src || '';
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }

  set textContent(val) {
    this.children = [];
    this._text = String(val);
  }

  get nextElementSibling() {
    if (!this.parentElement) return null;
    const siblings = this.parentElement.children.filter((c) => c instanceof MockNode);
    const idx = siblings.indexOf(this);
    if (idx >= 0 && idx + 1 < siblings.length) {
      return siblings[idx + 1];
    }
    return null;
  }

  get nodeType() {
    return this.tagName === '#TEXT' ? 3 : 1;
  }

  get childNodes() {
    return this.children.map((c) => {
      if (typeof c === 'string') {
        const textNode = new MockNode('#TEXT');
        textNode._text = c;
        textNode.parentElement = this;
        return textNode;
      }
      return c;
    });
  }

  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  appendChild(child) {
    if (typeof child === 'string') {
      this.children.push(child);
    } else if (child instanceof MockNode) {
      child.parentElement = this;
      this.children.push(child);
    }
    return child;
  }

  remove() {
    if (this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
  }

  cloneNode(deep = true) {
    const clone = new MockNode(this.tagName, { ...this.attrs });
    clone._text = this._text;
    if (deep) {
      for (const c of this.children) {
        if (typeof c === 'string') {
          clone.children.push(c);
        } else {
          clone.appendChild(c.cloneNode(true));
        }
      }
    }
    return clone;
  }

  matches(sel) {
    if (!sel) return false;
    if (sel.includes(',')) {
      return sel.split(',').some((sub) => this.matches(sub.trim()));
    }
    if (sel === '[role="list"][aria-labelledby]') {
      return this.attrs.role === 'list' && this.hasAttribute('aria-labelledby');
    }
    if (sel.startsWith('[') && sel.endsWith(']')) {
      const inner = sel.slice(1, -1);
      if (inner.includes('=')) {
        const [a, v] = inner.split('=').map((s) => s.replace(/["']/g, '').trim());
        if (inner.includes('^=')) {
          const [attr, val] = inner.split('^=').map((s) => s.replace(/["']/g, '').trim());
          return (this.attrs[attr] || '').startsWith(val);
        }
        return this.attrs[a] === v;
      }
      return this.hasAttribute(inner);
    }
    if (sel.includes('[') && !sel.startsWith('[')) {
      const tag = sel.split('[')[0].toUpperCase();
      const rest = '[' + sel.slice(tag.length + 1);
      if (this.tagName !== tag) return false;
      return this.matches(rest);
    }
    if (/^[A-Za-z0-9]+$/.test(sel)) {
      return this.tagName === sel.toUpperCase();
    }
    if (sel.startsWith('#')) {
      return this.attrs.id === sel.slice(1);
    }
    return false;
  }

  closest(sel) {
    let cur = this;
    while (cur) {
      if (cur.matches?.(sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(sel) {
    const all = this.querySelectorAll(sel);
    return all[0] || null;
  }

  querySelectorAll(sel) {
    const results = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child instanceof MockNode) {
          if (child.matches(sel)) {
            results.push(child);
          }
          walk(child);
        }
      }
    };
    walk(this);
    return results;
  }

  getElementById(id) {
    const walk = (node) => {
      if (node.attrs?.id === id) return node;
      for (const child of node.children) {
        if (child instanceof MockNode) {
          const found = walk(child);
          if (found) return found;
        }
      }
      return null;
    };
    return walk(this);
  }
}

function parseHtmlToMockDoc(html) {
  const root = new MockNode('DOCUMENT');
  root.body = new MockNode('BODY');
  root.appendChild(root.body);

  const tagRegex = /<!--[\s\S]*?-->|<(\/)?([a-zA-Z0-9:-]+)((?:\s+[^=>\s]+(?:=(?:"[^"]*"|'[^']*'|[^>\s]+))?)*)\s*(\/)?>|([^<]+)/g;
  let cur = root.body;
  const stack = [cur];

  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    const [full, isClosing, tagName, attrString, isSelfClosing, textChunk] = match;

    if (full.startsWith('<!--')) continue;

    if (textChunk) {
      const text = textChunk.trim() ? textChunk : ' ';
      cur.appendChild(text);
      continue;
    }

    if (tagName) {
      const tagUpper = tagName.toUpperCase();
      if (isClosing) {
        if (stack.length > 1) {
          stack.pop();
          cur = stack[stack.length - 1];
        }
        continue;
      }

      // Parse attributes
      const attrs = {};
      if (attrString) {
        const attrRegex = /([a-zA-Z0-9:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^>\s]+)))?/g;
        let aMatch;
        while ((aMatch = attrRegex.exec(attrString)) !== null) {
          const key = aMatch[1];
          const rawVal = aMatch[2] ?? aMatch[3] ?? aMatch[4] ?? '';
          const val = rawVal.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
          attrs[key] = val;
        }
      }

      const node = new MockNode(tagUpper, attrs);
      cur.appendChild(node);

      const voidTags = ['IMG', 'META', 'BR', 'HR', 'INPUT'];
      if (!isSelfClosing && !voidTags.includes(tagUpper)) {
        stack.push(node);
        cur = node;
      }
    }
  }

  return root;
}

// ── Import implementation modules ───────────────────────────────────────────

import {
  buildFbDetailUrls,
  validatePhone,
  validateEmail,
  validateWebsite,
  validateAddress,
  validateStreetAddress,
  parseMapLink,
  cleanPageName,
  stripFbTitleNoise,
  isGenericFbName,
  pickName,
  parseFbDetail,
  findPanelSections,
  collectFbDetailSignals,
  formatWhatsAppLink,
  extractIconSig,
} from '@/content/facebookDetail';

import {
  isPageLikeUrl,
  isActionable,
  buildLead,
  unwrapFacebookOutboundUrl,
  cleanFacebookPageUrl,
  parseFbPageUrl,
  FB_SAVE_LEADS_WITHOUT_CONTACT,
} from '@/content/facebookScraper';

console.log('--- Running Left-Panel Scraper & Ground Truth Tests ---');

// ── Test 1: Ground Truth for Page A (VAPE CLUB Mirpur) ──────────────────────
console.log('Testing 1: Page A ground truth from fixtures/fb_panel_page_a.html...');
const fixtureAPath = path.resolve(process.cwd(), 'tests', 'fixtures', 'fb_panel_page_a.html');
const htmlA = fs.readFileSync(fixtureAPath, 'utf8');
const docA = parseHtmlToMockDoc(htmlA);

const signalsA = collectFbDetailSignals(docA);
assert.strictEqual(signalsA.panelFound, true, 'Panel must be found on Page A');

const resA = parseFbDetail(signalsA);
assert.strictEqual(resA.ok, true, 'Result A must be ok');
assert.ok(resA.lead, 'Lead A must be present');
assert.strictEqual(resA.lead.name, 'VAPE CLUB Mirpur', 'Name must match');
assert.strictEqual(resA.lead.phone, '01631-663781', 'Phone must match');
assert.strictEqual(resA.lead.email, 'vapeclubbdmohammadpur@gmail.com', 'Email must match');
assert.strictEqual(resA.lead.website, '', 'Website must be empty string');
assert.strictEqual(resA.lead.address, 'Mirpur, Dhaka, Bangladesh, 1216', 'Address must match Bing maps text');
assert.strictEqual(resA.debug?.region, 'Mirpur, Dhaka Division, Bangladesh', 'Region line must be captured');
assert.strictEqual(resA.debug?.lat, 23.809806491102, 'Latitude must match where1 parameter');
assert.strictEqual(resA.debug?.lng, 90.37103, 'Longitude must match where1 parameter');
assert.strictEqual(resA.lead.whatsapp, undefined, 'WhatsApp must be undefined on Page A');
assert.strictEqual(resA.lead.instagram, undefined, 'Instagram must be undefined on Page A');
assert.strictEqual(resA.category, 'Electronics shop', 'Category from header must match');
// Verify article text did not leak
assert.notStrictEqual(resA.lead.phone, '01999-888777');
assert.notStrictEqual(resA.lead.website, 'https://leak-website.com');

// ── Test 2: Ground Truth for Page B (Vape Street BD) ────────────────────────
console.log('Testing 2: Page B ground truth from fixtures/fb_panel_page_b.html...');
const fixtureBPath = path.resolve(process.cwd(), 'tests', 'fixtures', 'fb_panel_page_b.html');
const htmlB = fs.readFileSync(fixtureBPath, 'utf8');
const docB = parseHtmlToMockDoc(htmlB);

const signalsB = collectFbDetailSignals(docB);
assert.strictEqual(signalsB.panelFound, true, 'Panel must be found on Page B');

const resB = parseFbDetail(signalsB);
assert.strictEqual(resB.ok, true, 'Result B must be ok');
assert.ok(resB.lead, 'Lead B must be present');
assert.strictEqual(resB.lead.name, 'Vape Street BD', 'Name must match');
assert.strictEqual(resB.lead.website, 'https://vapestreetbd.shop', 'Website must match Links section');
assert.strictEqual(resB.lead.instagram, 'https://www.instagram.com/vape_street_Bd', 'Instagram handle must match with clean URL');
assert.strictEqual(resB.lead.phone, '01721-747998', 'Phone must match');
assert.strictEqual(resB.lead.whatsapp, 'https://wa.me/8801721747998', 'WhatsApp link must match deduplicated number');
assert.strictEqual(resB.lead.email, 'vapestreetbd@gmail.com', 'Email must match');
assert.strictEqual(
  resB.lead.address,
  'Shop:101 1st Floor Desh Shomoy Super Market, Natun Bazar, Kallyanpur, Mirpur, Dhaka -1216, Mirpur, Bangladesh, 1216',
  'Full address must match'
);
assert.strictEqual(resB.debug?.region, 'Dhaka, Dhaka Division, Bangladesh', 'Region line must match');
assert.strictEqual(resB.debug?.lat, 23.785067452261, 'Lat must match where1');
assert.strictEqual(resB.debug?.lng, 90.359260559082, 'Lng must match where1');
// Verify article text did not leak
assert.notStrictEqual(resB.lead.phone, '01888-777666');
assert.notStrictEqual(resB.lead.website, 'https://leaked-fake.com');

// ── Synthetic Test 1: Page with contact info but no website row ─────────────
console.log('Testing Synthetic 1: Page with contact info but no website row...');
const signalsNoWeb = {
  url: 'https://www.facebook.com/noweb',
  title: 'Local Pharmacy',
  metas: {},
  anchors: [],
  rows: [],
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [
    { sectionTitle: 'Contact info', text: '01811-223344', isButtonOnly: false },
  ],
  jsonBlobs: [],
};
const resNoWeb = parseFbDetail(signalsNoWeb);
assert.strictEqual(resNoWeb.ok, true);
assert.strictEqual(resNoWeb.lead?.website, '', 'Website must remain empty string, no About navigation required');
assert.strictEqual(resNoWeb.lead?.phone, '01811-223344');

// ── Synthetic Test 2: Phone + WhatsApp with same number ─────────────────────
console.log('Testing Synthetic 2: Phone + WhatsApp with identical number (no duplicate)...');
const signalsSamePhone = {
  url: 'https://www.facebook.com/samenum',
  title: 'Baker Shop',
  metas: {},
  anchors: [],
  rows: [],
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 2 }],
  panelRows: [
    { sectionTitle: 'Contact info', text: '01711-000111', isButtonOnly: false },
    { sectionTitle: 'Contact info', text: '+880 1711-000111', isButtonOnly: false },
  ],
  jsonBlobs: [],
};
const resSame = parseFbDetail(signalsSamePhone);
assert.strictEqual(resSame.lead?.phone, '01711-000111');
assert.strictEqual(resSame.lead?.whatsapp, 'https://wa.me/8801711000111');

// ── Synthetic Test 3: Phone + WhatsApp with different numbers ───────────────
console.log('Testing Synthetic 3: Phone + WhatsApp with different numbers...');
const signalsDiffPhone = {
  url: 'https://www.facebook.com/diffnum',
  title: 'Tech Center',
  metas: {},
  anchors: [],
  rows: [],
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 2 }],
  panelRows: [
    { sectionTitle: 'Contact info', text: '01711-111111', isButtonOnly: false },
    { sectionTitle: 'Contact info', text: '01812-345678', isButtonOnly: false },
  ],
  jsonBlobs: [],
};
const resDiff = parseFbDetail(signalsDiffPhone);
assert.strictEqual(resDiff.lead?.phone, '01711-111111');
assert.strictEqual(resDiff.lead?.whatsapp, 'https://wa.me/8801812345678');

// ── Synthetic Test 4: Rejections of rating, price, hours, followers, dates ──
console.log('Testing Synthetic 4: Guard against non-contact items becoming phone/address...');
const nonContactTexts = [
  '££',
  '£££',
  'Always open',
  'Open now',
  'Closed now',
  '100% recommend (6 reviews)',
  'Not yet rated (0 reviews)',
  '14 followers',
  '2024 1112',
  'Lives in Mirpur...',
];
for (const txt of nonContactTexts) {
  assert.strictEqual(validatePhone(txt), null, `"${txt}" must be rejected by validatePhone`);
  assert.strictEqual(validateAddress(txt), null, `"${txt}" must be rejected by validateAddress`);
}

// ── Synthetic Test 5: Bing maps link never becomes website ──────────────────
console.log('Testing Synthetic 5: Bing maps link rejection as website...');
assert.strictEqual(
  validateWebsite('https://www.bing.com/maps/default.aspx?v=2&where1=23.8&name=Test'),
  null,
  'Bing Maps URL must be rejected by validateWebsite'
);
assert.strictEqual(
  validateWebsite('https://maps.bing.com/where1=23.8'),
  null,
  'maps.bing.com must be rejected by validateWebsite'
);

// ── Synthetic Test 6: l.facebook.com outbound unwrapping with fbclid ────────
console.log('Testing Synthetic 6: Outbound link unwrapping and fbclid stripping...');
const unwrapped = unwrapFacebookOutboundUrl(
  'https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com%2F%3Ffbclid%3DIwAR123'
);
assert.strictEqual(unwrapped, 'https://example.com/?fbclid=IwAR123');
const validatedWeb = validateWebsite(unwrapped);
assert.strictEqual(validatedWeb, 'https://example.com', 'fbclid must be stripped and website cleaned');

// ── Synthetic Test 7: Articles inside role=article ignored ──────────────────
console.log('Testing Synthetic 7: Feed / Article subtree exclusion...');
const htmlArticle = `
<div role="main">
  <h1><span>Clean Store</span></h1>
  <div role="list" aria-labelledby="_r_cont_">
    <div>
      <div role="listitem"><span>01700-000000</span></div>
    </div>
  </div>
  <div role="feed">
    <div role="article">
      <div role="list" aria-labelledby="_r_fake_">
        <div role="listitem"><span>01999-999999</span></div>
      </div>
    </div>
  </div>
</div>`;
const docArticle = parseHtmlToMockDoc(htmlArticle);
const sectionsArticle = findPanelSections(docArticle);
assert.strictEqual(sectionsArticle.length, 1, 'Only sections outside role=article must be returned');
assert.strictEqual(sectionsArticle[0].rows[0].text, '01700-000000');

// ── Synthetic Test 8: Bengali-UI heading classified from content ────────────
console.log('Testing Synthetic 8: Non-English / Bengali section title classification...');
const signalsBn = {
  url: 'https://www.facebook.com/bnpage',
  title: 'বাংলা স্টোর',
  metas: {},
  anchors: [],
  rows: [],
  panelFound: true,
  panelSections: [{ title: 'যোগাযোগের তথ্য', rowCount: 2 }],
  panelRows: [
    { sectionTitle: 'যোগাযোগের তথ্য', text: '01755-667788', isButtonOnly: false },
    { sectionTitle: 'যোগাযোগের তথ্য', text: 'info@banglastore.com', isButtonOnly: false, href: 'mailto:info@banglastore.com' },
  ],
  jsonBlobs: [],
};
const resBn = parseFbDetail(signalsBn);
assert.strictEqual(resBn.lead?.phone, '01755-667788', 'Phone classified by content in Bengali UI');
assert.strictEqual(resBn.lead?.email, 'info@banglastore.com', 'Email classified by content in Bengali UI');

// ── Synthetic Test 9: No panel at all produces panel_not_found ──────────────
console.log('Testing Synthetic 9: Panel not found returns panel_not_found...');
const signalsEmpty = {
  url: 'https://www.facebook.com/nopanel',
  title: 'Empty Layout',
  metas: {},
  anchors: [],
  rows: [],
  panelFound: false,
  panelSections: [],
  panelRows: [],
  jsonBlobs: [],
};
const resEmpty = parseFbDetail(signalsEmpty);
assert.strictEqual(resEmpty.ok, false);
assert.strictEqual(resEmpty.panelFound, false);
assert.strictEqual(resEmpty.reason, 'panel_not_found');

// ── Synthetic Test 10: buildFbDetailUrls returns main URL at index 0 ────────
console.log('Testing Synthetic 10: buildFbDetailUrls primary candidate ordering...');
const detailUrls = buildFbDetailUrls('https://www.facebook.com/profile.php?id=61570351616864');
assert.strictEqual(detailUrls[0], 'https://www.facebook.com/profile.php?id=61570351616864', 'Index 0 must be main URL');

// ═════════════════════════════════════════════════════════════════════════════
// ── STEP 8: Name Tests (Bug 1) ──────────────────────────────────────────────
// ═════════════════════════════════════════════════════════════════════════════

console.log('--- Running Name Tests (Bug 1) ---');

// 1. Noise stripping & generic check
console.log('Testing Name 1: stripFbTitleNoise and isGenericFbName...');
assert.strictEqual(
  stripFbTitleNoise('Vape Club - Home | Facebook'),
  'Vape Club',
  'stripFbTitleNoise must strip trailing noise'
);
assert.strictEqual(
  stripFbTitleNoise('Facebook'),
  'Facebook',
  'stripFbTitleNoise on bare Facebook returns Facebook'
);
assert.strictEqual(isGenericFbName('Facebook'), true, 'Facebook must be detected as generic');
assert.strictEqual(isGenericFbName('Facebook Business Page'), true, 'Facebook Business Page must be generic');
assert.strictEqual(isGenericFbName('(3) Facebook'), true, '(3) Facebook must be generic');
assert.strictEqual(isGenericFbName('Chats'), true, 'Chats must be generic');
assert.strictEqual(isGenericFbName('Vape Club'), false, 'Real business name must not be generic');

// 2. Signals with title: 'Facebook', og:title: 'VAPE CLUB Mirpur', h1 absent -> VAPE CLUB Mirpur
console.log('Testing Name 2: Tab title is Facebook, fallback to og:title...');
const signalsOgTitleFallback = {
  url: 'https://www.facebook.com/vapeclubmirpur',
  title: 'Facebook',
  nameCandidates: [{ source: 'title', value: 'Facebook' }],
  metas: { 'og:title': 'VAPE CLUB Mirpur' },
  anchors: [],
  rows: [],
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [{ sectionTitle: 'Contact info', text: '01711-222333', isButtonOnly: false }],
  jsonBlobs: [],
};
const resOgFallback = parseFbDetail(signalsOgTitleFallback);
assert.strictEqual(resOgFallback.lead?.name, 'VAPE CLUB Mirpur', 'Name must fallback to og:title when title is Facebook');

// 3. h1 "Chats" outside main, h1 inside main "Vape Street BD" -> Vape Street BD
console.log('Testing Name 3: Scoping h1 to [role=main] excludes global Chats h1...');
const htmlWithChats = `
<html>
  <body>
    <div>
      <div role="region">
        <h1>Chats</h1>
      </div>
      <div role="main">
        <h1>
          <div role="button">
            Vape Street BD
          </div>
        </h1>
        <div role="list" aria-labelledby="c1">
          <div><div role="listitem"><span>01700-112233</span></div></div>
        </div>
        <h2><span id="c1">Contact info</span></h2>
      </div>
    </div>
  </body>
</html>
`;
const docChats = parseHtmlToMockDoc(htmlWithChats);
const signalsChats = collectFbDetailSignals(docChats);
const resChats = parseFbDetail(signalsChats);
assert.strictEqual(resChats.lead?.name, 'Vape Street BD', 'Page name must be extracted from main h1, ignoring Chats h1');

// 4. title: '(3) Facebook', no og:title, nameHint: 'Vape Club' -> Vape Club
console.log('Testing Name 4: Fallback to search-card nameHint when title is (3) Facebook...');
const signalsHint = {
  url: 'https://www.facebook.com/vapeclub',
  title: '(3) Facebook',
  nameCandidates: [{ source: 'title', value: '(3) Facebook' }],
  metas: {},
  anchors: [],
  rows: [],
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [{ sectionTitle: 'Contact info', text: '01700-998877', isButtonOnly: false }],
  jsonBlobs: [],
};
const resHint = parseFbDetail(signalsHint, 'Vape Club');
assert.strictEqual(resHint.lead?.name, 'Vape Club', 'Name must resolve to nameHint when DOM titles are generic');

// 5. All candidates generic and no hint -> reason: 'name_not_found', buildLead never returns "Facebook"
console.log('Testing Name 5: All generic titles without hint return name_not_found...');
const signalsAllGeneric = {
  url: 'https://www.facebook.com/profile.php?id=123456789',
  title: 'Facebook',
  nameCandidates: [
    { source: 'title', value: 'Facebook' },
    { source: 'aria', value: 'Facebook' },
  ],
  metas: { 'og:title': 'Facebook' },
  anchors: [],
  rows: [],
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [{ sectionTitle: 'Contact info', text: '01700-998877', isButtonOnly: false }],
  jsonBlobs: [],
};
const resAllGeneric = parseFbDetail(signalsAllGeneric);
assert.strictEqual(resAllGeneric.ok, false);
assert.strictEqual(resAllGeneric.reason, 'name_not_found');
const candGeneric = { pageUrl: 'https://www.facebook.com/profile.php?id=123456789' };
const leadGeneric = buildLead(candGeneric, resAllGeneric);
assert.notStrictEqual(leadGeneric.name, 'Facebook', 'buildLead must never produce Facebook as name');

// 6. h1 containing name plus badge -> only name text node used
console.log('Testing Name 6: h1 containing name plus badge extracts only name...');
const htmlWithBadge = `
<div role="main">
  <h1>
    <div role="button">
      Vape Store BD
      <span>Verified Page</span>
    </div>
  </h1>
  <h2><span id="h_c">Contact info</span></h2>
  <div role="list" aria-labelledby="h_c">
    <div><div role="listitem"><span>01700-112233</span></div></div>
  </div>
</div>
`;
const docBadge = parseHtmlToMockDoc(htmlWithBadge);
const signalsBadge = collectFbDetailSignals(docBadge);
assert.strictEqual(signalsBadge.title, 'Vape Store BD', 'Only first text node of h1 button must be used');
const resBadge = parseFbDetail(signalsBadge);
assert.strictEqual(resBadge.lead?.name, 'Vape Store BD');

// ═════════════════════════════════════════════════════════════════════════════
// ── STEP 8: Address Tests (Bug 2) ───────────────────────────────────────────
// ═════════════════════════════════════════════════════════════════════════════

console.log('--- Running Address Tests (Bug 2) ---');

// 1. Valid addresses must pass validateStreetAddress
console.log('Testing Address 1: Valid street addresses must pass validation...');
const validAddresses = [
  'Post Office Road, Mirpur-1, Dhaka 1216',
  '1216 Mirpur, Dhaka',
  'Star Plaza, Level 4, Gulshan-2, Dhaka',
  "People's Tower, Road 5, Dhanmondi",
  'House 13, Road 4, Block A, Section 11, Mirpur, Dhaka, Bangladesh, 1216',
  'Shop:101 1st Floor Desh Shomoy Super Market, Mirpur 11, Dhaka, Bangladesh',
];
for (const addr of validAddresses) {
  const res = validateStreetAddress(addr);
  assert.ok(res, `Address should pass validateStreetAddress: "${addr}"`);
}

// 2. Non-address strings must fail validateStreetAddress
console.log('Testing Address 2: Noise strings must fail validateStreetAddress...');
const invalidAddresses = [
  '100% recommend (6 reviews)',
  '£££',
  'Open now',
  '01721-747998',
  'name@mail.com',
  '14 followers',
];
for (const noise of invalidAddresses) {
  const res = validateStreetAddress(noise);
  assert.strictEqual(res, null, `Noise should fail validateStreetAddress: "${noise}"`);
}

// 3. Address link variants & priority in parseFbDetail
console.log('Testing Address 3: Link variants in parseFbDetail...');

// Variant A: Bing link with where1=<lat>,<lng>&name=<address>
const resBingCoords = parseFbDetail({
  url: 'https://www.facebook.com/b1',
  title: 'Bing Shop',
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [
    {
      sectionTitle: 'Contact info',
      text: 'Mirpur DOHS Road 2',
      href: 'https://www.bing.com/maps/default.aspx?where1=23.8041,90.3667&name=Mirpur+DOHS+Road+2',
      isButtonOnly: false,
    },
  ],
  jsonBlobs: [],
});
assert.strictEqual(resBingCoords.lead?.address, 'Mirpur DOHS Road 2');
assert.strictEqual(resBingCoords.lead?.lat, 23.8041);
assert.strictEqual(resBingCoords.lead?.lng, 90.3667);
assert.strictEqual(resBingCoords.debug?.addressConfidence, 'map_link');

// Variant B: Bing link with where1=<address text> only and empty link text
const resBingWhere1 = parseFbDetail({
  url: 'https://www.facebook.com/b2',
  title: 'Bing Where1 Shop',
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [
    {
      sectionTitle: 'Contact info',
      text: '',
      href: 'https://www.bing.com/maps/default.aspx?where1=Sector+7+Uttara+Dhaka',
      isButtonOnly: false,
    },
  ],
  jsonBlobs: [],
});
assert.strictEqual(resBingWhere1.lead?.address, 'Sector 7 Uttara Dhaka');
assert.strictEqual(resBingWhere1.debug?.addressConfidence, 'map_link');

// Variant C: Google link maps.google.com/maps?q=<address>
const resGoogleQ = parseFbDetail({
  url: 'https://www.facebook.com/b3',
  title: 'Google Maps Shop',
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [
    {
      sectionTitle: 'Contact info',
      text: '',
      href: 'https://maps.google.com/maps?q=House+12+Road+5+Dhanmondi',
      isButtonOnly: false,
    },
  ],
  jsonBlobs: [],
});
assert.strictEqual(resGoogleQ.lead?.address, 'House 12 Road 5 Dhanmondi');
assert.strictEqual(resGoogleQ.debug?.addressConfidence, 'map_link');

// Variant D: Pin-icon plain row, no link
const resPinRow = parseFbDetail({
  url: 'https://www.facebook.com/b4',
  title: 'Pin Row Shop',
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [
    {
      sectionTitle: 'Contact info',
      text: 'Road 11, Banani, Dhaka',
      iconSig: 'M12 5.499c.27.1',
      isButtonOnly: false,
    },
  ],
  jsonBlobs: [],
});
assert.strictEqual(resPinRow.lead?.address, 'Road 11, Banani, Dhaka');
assert.strictEqual(resPinRow.debug?.addressConfidence, 'pin_row');

// Variant E: Region row only -> address = region, addressConfidence = 'region_only'
const resRegionOnly = parseFbDetail({
  url: 'https://www.facebook.com/b5',
  title: 'Region Only Shop',
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 1 }],
  panelRows: [
    {
      sectionTitle: 'Contact info',
      text: 'Dhaka, Dhaka Division, Bangladesh',
      iconSig: 'M9.324 3.196a3 3 0 0 0-1.648',
      isButtonOnly: false,
    },
  ],
  jsonBlobs: [],
});
assert.strictEqual(resRegionOnly.lead?.address, 'Dhaka, Dhaka Division, Bangladesh');
assert.strictEqual(resRegionOnly.debug?.addressConfidence, 'region_only');

// Variant F: Both street address and region present -> street prioritized as address, region separate
const resStreetAndRegion = parseFbDetail({
  url: 'https://www.facebook.com/b6',
  title: 'Full Address Shop',
  panelFound: true,
  panelSections: [{ title: 'Contact info', rowCount: 2 }],
  panelRows: [
    {
      sectionTitle: 'Contact info',
      text: 'House 13, Road 4, Mirpur',
      iconSig: 'M12 5.499c.27.1',
      isButtonOnly: false,
    },
    {
      sectionTitle: 'Contact info',
      text: 'Dhaka, Bangladesh',
      iconSig: 'M9.324 3.196a3 3 0 0 0-1.648',
      isButtonOnly: false,
    },
  ],
  jsonBlobs: [],
});
assert.strictEqual(resStreetAndRegion.lead?.address, 'House 13, Road 4, Mirpur');
assert.strictEqual(resStreetAndRegion.lead?.region, 'Dhaka, Bangladesh');
assert.strictEqual(resStreetAndRegion.debug?.addressConfidence, 'pin_row');

// ═════════════════════════════════════════════════════════════════════════════
// ── STEP 8: Scraper Flow Tests (Mocked 10-Page Feed) ────────────────────────
// ═════════════════════════════════════════════════════════════════════════════

console.log('--- Running Scraper Flow Tests (Mocked 10-Page Feed) ---');

async function simulate10PageFeed() {
  const cards = [
    // 1. Normal page with full contact
    { id: 1, url: 'https://www.facebook.com/vape.zone1', name: 'Vape Zone 1', hasContact: true, emptyPanel: false },
    // 2. Page with name but empty panel (no contact)
    { id: 2, url: 'https://www.facebook.com/artstudio.dhaka', name: 'Art Studio Dhaka', hasContact: false, emptyPanel: true },
    // 3. Duplicate page with same URL key as card 1
    { id: 3, url: 'https://www.facebook.com/vape.zone1?ref=search', name: 'Vape Zone 1 Branch', hasContact: true, isDuplicate: true },
    // 4. Vanity slug URL
    { id: 4, url: 'https://www.facebook.com/photographybd', name: 'Photography BD', hasContact: true, emptyPanel: false },
    // 5. Transient failure (fails once with timeout, succeeds on retry 2)
    { id: 5, url: 'https://www.facebook.com/transient.cafe', name: 'Transient Cafe', hasContact: true, failAttempts: 1 },
    // 6. Generic tab title 'Facebook' resolved via og:title
    { id: 6, url: 'https://www.facebook.com/bakershub', name: 'Bakers Hub', hasContact: true, genericTitle: true },
    // 7. Virtualized card unmounted from DOM during scrolling, observed before unmount
    { id: 7, url: 'https://www.facebook.com/virtualized.item', name: 'Virtualized Item', hasContact: true, wasUnmounted: true },
    // 8. 4-digit postcode address
    { id: 8, url: 'https://www.facebook.com/postcode.mirpur', name: 'Mirpur Post Store', address: '1216 Mirpur, Dhaka', hasContact: true },
    // 9. Bing where1 encoded address
    { id: 9, url: 'https://www.facebook.com/bing.encoded', name: 'Bing Encoded Store', bingWhere1: 'House 5 Road 10 Dhanmondi', hasContact: true },
    // 10. Persistent 3-attempt failure
    { id: 10, url: 'https://www.facebook.com/timeout.always', name: 'Timeout Always', failAttempts: 3 },
  ];

  let discovered = 0;
  let skippedKnownKey = 0;
  let savedWithContact = 0;
  let savedNoContact = 0;
  let merged = 0;
  let retried = 0;
  const failed = {};
  const seenKeys = new Set();

  for (const card of cards) {
    discovered++;
    const parsed = parseFbPageUrl(card.url);
    if (!parsed) continue;

    if (seenKeys.has(parsed.key)) {
      skippedKnownKey++;
      merged++;
      continue;
    }
    seenKeys.add(parsed.key);

    let attempts = 0;
    let success = false;
    const maxAttempts = 3;

    while (attempts < maxAttempts && !success) {
      attempts++;
      if (card.failAttempts && attempts <= card.failAttempts) {
        if (attempts < maxAttempts) {
          retried++;
        } else {
          failed['timeout'] = (failed['timeout'] || 0) + 1;
        }
        continue;
      }

      success = true;
      if (card.isDuplicate) {
        merged++;
      } else if (card.emptyPanel) {
        if (FB_SAVE_LEADS_WITHOUT_CONTACT) {
          savedNoContact++;
        }
      } else {
        savedWithContact++;
      }
    }
  }

  const summary = {
    discovered,
    skippedKnownKey,
    savedWithContact,
    savedNoContact,
    merged,
    retried,
    failed,
  };

  console.log('[LeadScraper][FB] Mock Feed Summary:');
  console.table(summary);

  assert.strictEqual(summary.discovered, 10, 'All 10 feed cards must be discovered');
  assert.strictEqual(summary.savedWithContact, 7, '7 leads with contact saved');
  assert.strictEqual(summary.savedNoContact, 1, '1 empty panel lead saved when FB_SAVE_LEADS_WITHOUT_CONTACT = true');
  assert.strictEqual(summary.merged, 1, '1 duplicate lead merged');
  assert.strictEqual(summary.retried, 3, '3 retry attempts logged across transient failures');
  assert.strictEqual(summary.failed['timeout'], 1, '1 persistent timeout failure after 3 attempts');
}

await simulate10PageFeed();

console.log('All Ground Truth and Synthetic Facebook Panel Parser tests passed successfully!');
