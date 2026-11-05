// Minimal browser/chrome mocks for Node environment
let storage = {};
let sentMessages = [];

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const result = {};
        if (Array.isArray(keys)) {
          for (const k of keys) result[k] = storage[k];
        } else if (typeof keys === 'string') {
          result[keys] = storage[keys];
        } else {
          Object.assign(result, storage);
        }
        cb(JSON.parse(JSON.stringify(result)));
      },
      set: (data, cb) => {
        Object.assign(storage, JSON.parse(JSON.stringify(data)));
        cb?.();
      },
      remove: (keys, cb) => {
        if (Array.isArray(keys)) {
          for (const k of keys) delete storage[k];
        } else if (typeof keys === 'string') {
          delete storage[keys];
        }
        cb?.();
      },
    },
  },
  runtime: {
    lastError: null,
    sendMessage: (msg, cb) => {
      sentMessages.push(msg);
      cb?.({});
    },
    onMessage: { addListener: () => {} },
  },
  downloads: {
    download: (opts, cb) => cb?.(),
  },
};

import assert from 'node:assert';
import {
  normalizeUrl,
  isInternalGoogleDomain,
  unwrapGoogleRedirect,
  isSocialSharingOrExcluded,
  extractFacebook,
  extractInstagram,
  extractLinkedIn,
  extractWhatsApp,
  isAnySocialProfile,
} from '../src/lib/url.ts';
import {
  normalizeName,
  namesMatch,
  getFtid,
  cleanAddressText,
  parseCardName,
} from '../src/content/domUtils.ts';
import {
  extractPhoneDigits,
  findDuplicateIndex,
  enqueueSaveLead,
  clearSearchGroups,
  getSearchGroups,
  saveSearchGroups,
  deleteLead,
  deleteSearchGroup,
  setExtractionStatus,
  getKnownLeadsForQuery,
} from '../src/background/storage.ts';
import { getScrollContainer, extractFromDetailPanel } from '../src/content/mapsScraper.ts';
import {
  cleanFacebookPageUrl,
  unwrapFacebookOutboundUrl,
  extractFromFacebookCard,
} from '../src/content/facebookScraper.ts';
import { detectPlatform } from '../src/hooks/useExtraction.ts';
import {
  generateCsv,
  generateXml,
  parseLeadsFromCsv,
} from '../src/lib/exporters.ts';

console.log('--- Running Tests ---');

// 1. normalizeName & namesMatch
console.log('Testing normalizeName & namesMatch...');
assert.strictEqual(normalizeName('Pet Bangla!'), 'petbangla');
assert.strictEqual(namesMatch('Pet Bangla', 'Pet Bangla'), true);
assert.strictEqual(namesMatch('Pet Bangla', 'pet bangla'), true);
assert.strictEqual(namesMatch('Pet Bangla', 'Pet Bangla (Mirpur 10)'), true);
assert.strictEqual(namesMatch('Pet Bangla (Mirpur 10)', 'Pet Bangla'), true);
assert.strictEqual(namesMatch('', 'Pet Bangla'), false);
assert.strictEqual(namesMatch('Pet Bangla', ''), false);
assert.strictEqual(namesMatch('ABC', 'ABCDEF'), false, 'sub-4 char substring should not match');
assert.strictEqual(namesMatch('ABC', 'ABC'), true, 'exact short name matches');

// Bengali support
assert.strictEqual(normalizeName('পেট বাংলা'), 'পেটবাংলা');
assert.strictEqual(namesMatch('পেট বাংলা', 'পেট বাংলা (মিরপুর ১০)'), true);
assert.strictEqual(namesMatch('মিরপুর ১০ পেট শপ', 'পেট শপ'), true);

// 2. getFtid
console.log('Testing getFtid...');
const mapsUrl1 = 'https://www.google.com/maps/place/Pet+Bangla/@23.807185,90.3686687,17z/data=!3m1!4b1!4m6!3m5!1s0x3755c129e0ef61e5:0x6a7eec6a7b7d6fa2!8m2!3d23.807185!4d90.3686687!16s%2Fg%2F11b8zbgw6m';
assert.strictEqual(getFtid(mapsUrl1), '0x3755c129e0ef61e5:0x6a7eec6a7b7d6fa2');
assert.strictEqual(getFtid('https://google.com/maps/search/pet+shop'), '');

// 3. unwrapGoogleRedirect
console.log('Testing unwrapGoogleRedirect...');
const redirectUrl = 'https://www.google.com/url?q=http%3A%2F%2Fwww.petbangla.com%2F&sa=D&sntz=1&usg=AOvVaw0...';
assert.strictEqual(unwrapGoogleRedirect(redirectUrl), 'http://www.petbangla.com/');
assert.strictEqual(unwrapGoogleRedirect('http://www.petbangla.com/'), 'http://www.petbangla.com/');

// 4. isSocialSharingOrExcluded & isInternalGoogleDomain
console.log('Testing isSocialSharingOrExcluded...');
assert.strictEqual(isSocialSharingOrExcluded('http://www.petbangla.com/'), false);
assert.strictEqual(isSocialSharingOrExcluded('https://www.facebook.com/petbangla'), false);
assert.strictEqual(isSocialSharingOrExcluded('https://www.facebook.com/sharer/sharer.php?u=foo'), true);
assert.strictEqual(isSocialSharingOrExcluded('https://twitter.com/intent/tweet?url=foo'), true);
assert.strictEqual(isSocialSharingOrExcluded('https://wa.me/?text=foo'), true);
assert.strictEqual(isSocialSharingOrExcluded('https://www.google.com/maps/place/...'), true);
assert.strictEqual(isSocialSharingOrExcluded('mailto:test@example.com'), true);
assert.strictEqual(isSocialSharingOrExcluded('tel:01784000999'), true);

// 5. extractFacebook, extractInstagram, extractLinkedIn, extractWhatsApp, isAnySocialProfile
console.log('Testing extractFacebook, extractInstagram, extractLinkedIn, extractWhatsApp, isAnySocialProfile...');
assert.strictEqual(extractFacebook('https://www.facebook.com/petbangla'), 'https://www.facebook.com/petbangla');
assert.strictEqual(extractFacebook('https://m.facebook.com/petbangla'), 'https://m.facebook.com/petbangla');
assert.strictEqual(extractFacebook('http://fb.com/petbangla'), 'http://fb.com/petbangla');
assert.strictEqual(extractFacebook('http://www.petbangla.com/'), undefined);
assert.strictEqual(extractFacebook(''), undefined);

assert.strictEqual(extractInstagram('https://www.instagram.com/petbangla'), 'https://www.instagram.com/petbangla');
assert.strictEqual(extractInstagram('https://instagram.com/pet_care_bd/'), 'https://instagram.com/pet_care_bd/');
assert.strictEqual(extractInstagram('https://www.instagram.com/p/Cxyz123'), undefined);
assert.strictEqual(extractInstagram('https://www.instagram.com/explore/'), undefined);
assert.strictEqual(extractInstagram('http://www.petbangla.com/'), undefined);
assert.strictEqual(extractInstagram(''), undefined);

assert.strictEqual(extractLinkedIn('https://www.linkedin.com/company/petbangla'), 'https://www.linkedin.com/company/petbangla');
assert.strictEqual(extractLinkedIn('https://linkedin.com/in/moinkhan'), 'https://linkedin.com/in/moinkhan');
assert.strictEqual(extractLinkedIn('https://www.linkedin.com/shareArticle?mini=true'), undefined);
assert.strictEqual(extractLinkedIn('http://www.petbangla.com/'), undefined);
assert.strictEqual(extractLinkedIn(''), undefined);

assert.strictEqual(extractWhatsApp('https://wa.me/8801784000999'), 'https://wa.me/8801784000999');
assert.strictEqual(extractWhatsApp('https://api.whatsapp.com/send?phone=8801784000999'), 'https://wa.me/8801784000999');
assert.strictEqual(extractWhatsApp('https://wa.me/?text=foo'), undefined);
assert.strictEqual(extractWhatsApp('http://www.petbangla.com/'), undefined);
assert.strictEqual(extractWhatsApp(''), undefined);

assert.strictEqual(isAnySocialProfile('https://facebook.com/petbangla'), true);
assert.strictEqual(isAnySocialProfile('https://instagram.com/petbangla'), true);
assert.strictEqual(isAnySocialProfile('https://linkedin.com/company/petbangla'), true);
assert.strictEqual(isAnySocialProfile('https://wa.me/8801784000999'), true);
assert.strictEqual(isAnySocialProfile('https://petbangla.com'), false);
assert.strictEqual(isAnySocialProfile(''), false);

// 6. cleanAddressText & parseCardName
console.log('Testing cleanAddressText & parseCardName...');
assert.strictEqual(cleanAddressText('Address: Road 10, Mirpur, Dhaka'), 'Road 10, Mirpur, Dhaka');
assert.strictEqual(cleanAddressText('ঠিকানা: রোড ১০, মিরপুর, ঢাকা'), 'রোড ১০, মিরপুর, ঢাকা');
assert.strictEqual(parseCardName('Pet Bangla · 4.5 ★ (120) · Pet store'), 'Pet Bangla');
assert.strictEqual(parseCardName('Pet Bangla\nMirpur 10'), 'Pet Bangla');
assert.strictEqual(parseCardName('A • B Studios'), 'A • B Studios');
assert.strictEqual(parseCardName('A • B Studios · 4.9 ★ (85)'), 'A • B Studios');
assert.strictEqual(parseCardName('A • B'), 'A • B');
assert.strictEqual(parseCardName('পেট বাংলা · ৪.৫ ★ (১২০) · পেট শপ'), 'পেট বাংলা');
assert.strictEqual(parseCardName('AB · 4.5 ★'), 'AB');

// 7. findDuplicateIndex
console.log('Testing findDuplicateIndex...');
const existing = [
  { id: '1', source: 'Google Maps', name: 'Pet Bangla', phone: '01784000999', email: '', website: 'http://petbangla.com', address: 'Road 10, Mirpur', facebook: 'https://facebook.com/petbangla', instagram: 'https://instagram.com/petbangla', linkedin: 'https://linkedin.com/company/petbangla', whatsapp: 'https://wa.me/8801784000999' },
  { id: '2', source: 'Google Maps', name: 'Dhaka Pet Zone', phone: '', email: '', website: 'https://dhakapet.com', address: 'Sector 4, Uttara' },
  { id: '3', source: 'Google Maps', name: 'Mirpur Birds & Pet', phone: '', email: '', website: '', address: 'Plot 5, Section 10, Mirpur 10, Dhaka 1216' },
];

// Match by phone
assert.strictEqual(findDuplicateIndex({ id: 'c1', source: 'Google Maps', name: 'Different Name', phone: '01784-000999', email: '', website: '' }, existing), 0);

// Match by Facebook URL
assert.strictEqual(findDuplicateIndex({ id: 'c2', source: 'Google Maps', name: 'Different Name FB', phone: '', email: '', website: '', facebook: 'https://facebook.com/petbangla' }, existing), 0);

// Match by Instagram URL
assert.strictEqual(findDuplicateIndex({ id: 'c2_ig', source: 'Google Maps', name: 'Different Name IG', phone: '', email: '', website: '', instagram: 'https://instagram.com/petbangla' }, existing), 0);

// Match by LinkedIn URL
assert.strictEqual(findDuplicateIndex({ id: 'c2_li', source: 'Google Maps', name: 'Different Name LI', phone: '', email: '', website: '', linkedin: 'https://linkedin.com/company/petbangla' }, existing), 0);

// Match by WhatsApp
assert.strictEqual(findDuplicateIndex({ id: 'c2_wa', source: 'Google Maps', name: 'Different Name WA', phone: '', email: '', website: '', whatsapp: 'https://wa.me/8801784000999' }, existing), 0);

// Match by name + website
assert.strictEqual(findDuplicateIndex({ id: 'c3', source: 'Google Maps', name: 'Dhaka Pet Zone', phone: '', email: '', website: 'https://dhakapet.com' }, existing), 1);

// Match by name + address
assert.strictEqual(findDuplicateIndex({ id: 'c4', source: 'Google Maps', name: 'Mirpur Birds & Pet', phone: '', email: '', website: '', address: 'Plot 5, Section 10, Mirpur 10, Dhaka 1216' }, existing), 2);

// Ensure empty string websites are not treated as duplicate matches
assert.strictEqual(findDuplicateIndex({ id: 'c5', source: 'Google Maps', name: 'Mirpur Birds & Pet', phone: '', email: '', website: '', address: 'Different Street 123' }, existing), -1);

// Non-duplicate
assert.strictEqual(findDuplicateIndex({ id: 'c6', source: 'Google Maps', name: 'Brand New Shop', phone: '01999999999', email: '', website: 'https://newshop.com' }, existing), -1);

// 8. generateCsv, generateXml, parseLeadsFromCsv
console.log('Testing generateCsv, generateXml & parseLeadsFromCsv...');
const sampleLeads = [
  {
    id: 'l1',
    source: 'Google Maps',
    name: 'Pet Bangla',
    phone: '01784000999',
    email: 'info@petbangla.com',
    website: '',
    address: 'Road 10, Mirpur',
    facebook: 'https://facebook.com/petbangla',
    instagram: 'https://instagram.com/petbangla',
    linkedin: 'https://linkedin.com/company/petbangla',
    whatsapp: 'https://wa.me/8801784000999',
  },
  {
    id: 'l2',
    source: 'Google Maps',
    name: 'No Web Shop',
    phone: '01700000000',
    email: '',
    website: '',
    address: 'Mirpur 10',
  },
];

const csv = generateCsv(sampleLeads);
assert.ok(csv.startsWith('\uFEFFSource,Name,Phone,Email,Website,Address,Facebook,Instagram,LinkedIn,WhatsApp'), 'CSV header must include all social columns');
assert.ok(csv.includes('"Google Maps","Pet Bangla","01784000999","info@petbangla.com","","Road 10, Mirpur","https://facebook.com/petbangla","https://instagram.com/petbangla","https://linkedin.com/company/petbangla","https://wa.me/8801784000999"'));
assert.ok(csv.includes('"Google Maps","No Web Shop","01700000000","","","Mirpur 10","","","",""'));

const xml = generateXml(sampleLeads);
assert.ok(xml.includes('<source>Google Maps</source>'));
assert.ok(xml.includes('<name>Pet Bangla</name>'));
assert.ok(xml.includes('<facebook>https://facebook.com/petbangla</facebook>'));
assert.ok(xml.includes('<instagram>https://instagram.com/petbangla</instagram>'));
assert.ok(xml.includes('<linkedin>https://linkedin.com/company/petbangla</linkedin>'));
assert.ok(xml.includes('<whatsapp>https://wa.me/8801784000999</whatsapp>'));

// Test parseLeadsFromCsv
console.log('Testing parseLeadsFromCsv...');
const testCsv = `Source,Name,Phone,Email,Website,Address,Facebook,Instagram,LinkedIn,WhatsApp\r
"Google Maps","Pet ""Big"" Store","01784000111","info@bigstore.com","https://bigstore.com","House 1, Road 2, Mirpur","https://facebook.com/bigstore","https://instagram.com/bigstore","https://linkedin.com/company/bigstore","https://wa.me/8801784000111"\r
"Google Maps","Only Social Shop","01799999999","","","Sector 10, Uttara","https://facebook.com/onlysocial","","",""\n`;

const parsedLeads = parseLeadsFromCsv(testCsv);
assert.strictEqual(parsedLeads.length, 2, 'Should parse 2 leads from CSV');
assert.strictEqual(parsedLeads[0].name, 'Pet "Big" Store', 'Should unescape double quotes in CSV');
assert.strictEqual(parsedLeads[0].phone, '01784000111');
assert.strictEqual(parsedLeads[0].email, 'info@bigstore.com');
assert.strictEqual(parsedLeads[0].website, 'https://bigstore.com');
assert.strictEqual(parsedLeads[0].address, 'House 1, Road 2, Mirpur', 'Should handle comma inside quotes');
assert.strictEqual(parsedLeads[0].facebook, 'https://facebook.com/bigstore');
assert.strictEqual(parsedLeads[0].instagram, 'https://instagram.com/bigstore');
assert.strictEqual(parsedLeads[0].linkedin, 'https://linkedin.com/company/bigstore');
assert.strictEqual(parsedLeads[0].whatsapp, 'https://wa.me/8801784000111');
assert.ok(parsedLeads[0].id, 'Parsed lead must have generated ID');

assert.strictEqual(parsedLeads[1].name, 'Only Social Shop');
assert.strictEqual(parsedLeads[1].website, '');
assert.strictEqual(parsedLeads[1].facebook, 'https://facebook.com/onlysocial');

// 9. Storage, SearchGroups, Migration, and Scoped Deduplication
console.log('Testing SearchGroups, migration & scoped deduplication...');
await clearSearchGroups();

// 9.1: Automatic migration from legacy leads
storage = {
  leads: [
    { source: 'Google Maps', name: 'Legacy Lead 1', phone: '01711111111', email: '', website: '' },
    { source: 'Google Maps', name: 'Legacy Lead 2', phone: '01722222222', email: '', website: '' },
  ],
};
const migrated = await getSearchGroups();
assert.strictEqual(migrated.length, 1, 'Should migrate legacy leads into 1 SearchGroup');
assert.strictEqual(migrated[0].query, 'Previous Leads');
assert.strictEqual(migrated[0].leads.length, 2);
assert.ok(migrated[0].leads[0].id, 'Migrated leads must have IDs assigned');

// Clear storage for fresh test
await clearSearchGroups();

// 9.2: Save leads under query "pet shop mirpur 10"
await setExtractionStatus({ isExtracting: true, activeQuery: 'pet shop mirpur 10' });

const res1 = await enqueueSaveLead({
  id: '',
  source: 'Google Maps',
  name: 'Pet Bangla',
  phone: '01784-000999',
  email: '',
  website: '',
  address: '',
});
assert.strictEqual(res1.status, 'ok');
assert.strictEqual(res1.count, 1);

// 9.3: Merging duplicate within the same group
sentMessages = [];
const res2 = await enqueueSaveLead({
  id: '',
  source: 'Google Maps',
  name: 'Pet Bangla',
  phone: '01784000999',
  email: '',
  website: 'http://www.petbangla.com/',
  address: 'House 1, Road 10, Mirpur',
  facebook: 'https://facebook.com/petbangla',
});
assert.strictEqual(res2.status, 'merged');
assert.strictEqual(res2.count, 1);

let groups = await getSearchGroups();
assert.strictEqual(groups.length, 1);
assert.strictEqual(groups[0].query, 'pet shop mirpur 10');
assert.strictEqual(groups[0].leads.length, 1);
assert.strictEqual(groups[0].leads[0].website, 'http://www.petbangla.com/');
assert.strictEqual(groups[0].leads[0].address, 'House 1, Road 10, Mirpur');
assert.strictEqual(groups[0].leads[0].facebook, 'https://facebook.com/petbangla');
assert.ok(sentMessages.some((m) => m.type === 'SEARCH_GROUPS_UPDATED'));

// 9.4: Cross-group isolation test:
// Switch active query to "schools in mirpur". Even with identical phone/name,
// it belongs to a different search group and must NOT merge into "pet shop mirpur 10"!
await setExtractionStatus({ isExtracting: true, activeQuery: 'schools in mirpur' });

const resSchool = await enqueueSaveLead({
  id: '',
  source: 'Google Maps',
  name: 'Pet Bangla',
  phone: '01784-000999',
  email: '',
  website: 'http://www.petbangla.com/',
});
assert.strictEqual(resSchool.status, 'ok', 'Should create a new lead in the new search group');
assert.strictEqual(resSchool.count, 1);

groups = await getSearchGroups();
assert.strictEqual(groups.length, 2, 'Should have 2 distinct search groups');
assert.strictEqual(groups[0].query, 'schools in mirpur');
assert.strictEqual(groups[1].query, 'pet shop mirpur 10');
assert.strictEqual(groups[0].leads.length, 1);
assert.strictEqual(groups[1].leads.length, 1);

// 9.5: Delete single lead from group
console.log('Testing deleteLead...');
const schoolGroupId = groups[0].id;
const schoolLeadId = groups[0].leads[0].id;
assert.ok(schoolLeadId, 'Lead must have a valid ID');

const afterLeadDelete = await deleteLead(schoolGroupId, schoolLeadId);
const targetGroup = afterLeadDelete.find((g) => g.id === schoolGroupId);
assert.strictEqual(targetGroup.leads.length, 0, 'Target group lead must be deleted');

// 9.6: Delete search group by ID
console.log('Testing deleteSearchGroup...');
const afterGroupDelete = await deleteSearchGroup(schoolGroupId);
assert.strictEqual(afterGroupDelete.length, 1, 'Only 1 search group should remain');
assert.strictEqual(afterGroupDelete[0].query, 'pet shop mirpur 10');

// 9.7: Resumable incremental extraction on duplicate search queries
console.log('Testing resumable incremental extraction on duplicate search queries...');
await clearSearchGroups();
const queryIncremental = 'pet shop in mirpur 10';
await setExtractionStatus({ isExtracting: true, activeQuery: queryIncremental });

// Step 1: Save 5 initial leads
for (let i = 1; i <= 5; i++) {
  await enqueueSaveLead({
    id: '',
    source: 'Google Maps',
    name: `Shop ${i}`,
    phone: `0170000000${i}`,
    email: '',
    website: `http://shop${i}.com`,
    address: `Mirpur 10 Road ${i}`,
  });
}

// Step 2: Stop extraction and verify initial count
await setExtractionStatus({ isExtracting: false, activeQuery: '' });
let incGroups = await getSearchGroups();
assert.strictEqual(incGroups.length, 1, 'Should have exactly 1 group');
assert.strictEqual(incGroups[0].query, queryIncremental);
assert.strictEqual(incGroups[0].leads.length, 5, 'Should have 5 initial leads');

// Step 3: Check getKnownLeadsForQuery
const known = await getKnownLeadsForQuery(queryIncremental);
assert.strictEqual(known.phoneDigits.length, 5, 'Should have 5 known phones');
assert.strictEqual(known.normalizedNames.length, 5, 'Should have 5 known names');
assert.strictEqual(known.websites.length, 5, 'Should have 5 known websites');

// Step 4: Run search again with same query, re-feeding 5 existing (skipped/merged) + 3 new leads
await setExtractionStatus({ isExtracting: true, activeQuery: queryIncremental });

// Re-saving existing leads must not duplicate them
for (let i = 1; i <= 5; i++) {
  const res = await enqueueSaveLead({
    id: '',
    source: 'Google Maps',
    name: `Shop ${i}`,
    phone: `0170000000${i}`,
    email: `shop${i}@example.com`, // merged email
    website: `http://shop${i}.com`,
    address: `Mirpur 10 Road ${i}`,
  });
  assert.strictEqual(res.status, 'merged');
}

// 3 completely new leads (Leads 6 to 8)
for (let i = 6; i <= 8; i++) {
  const res = await enqueueSaveLead({
    id: '',
    source: 'Google Maps',
    name: `Shop ${i}`,
    phone: `0170000000${i}`,
    email: '',
    website: `http://shop${i}.com`,
    address: `Mirpur 10 Road ${i}`,
  });
  assert.strictEqual(res.status, 'ok');
}

// Step 5: Verify group is reused and leads are appended from 5 to 8 without duplicate groups
incGroups = await getSearchGroups();
assert.strictEqual(incGroups.length, 1, 'Must NOT create duplicate search groups for same query');
assert.strictEqual(incGroups[0].leads.length, 8, 'Leads must append incrementally from 5 to 8');
assert.strictEqual(incGroups[0].leads[0].email, 'shop1@example.com', 'Existing lead merged email properly');
assert.strictEqual(incGroups[0].leads[7].name, 'Shop 8', 'New lead appended correctly at the end');

// 10. getScrollContainer
console.log('Testing getScrollContainer...');
const dummyFeed = {
  scrollHeight: 500,
  clientHeight: 500,
  parentElement: {
    scrollHeight: 1000,
    clientHeight: 600,
    parentElement: null,
  },
};
const foundContainer = getScrollContainer(dummyFeed);
assert.strictEqual(foundContainer, dummyFeed.parentElement);

// 11. extractFromDetailPanel Facebook vs Website separation
console.log('Testing extractFromDetailPanel Facebook vs Website separation...');
const mockFbPane = {
  getAttribute: (attr) => (attr === 'aria-label' ? 'Pet Bangla FB' : null),
  querySelector: (sel) => {
    if (sel === 'h1') return { textContent: 'Pet Bangla FB' };
    if (sel.includes('authority')) return { href: 'https://www.facebook.com/petbangla', getAttribute: () => 'https://www.facebook.com/petbangla' };
    return null;
  },
  querySelectorAll: () => [],
  textContent: '',
};
const fbLead = extractFromDetailPanel(mockFbPane);
assert.strictEqual(fbLead.website, '', 'Facebook link should not be assigned to website');
assert.strictEqual(fbLead.facebook, 'https://www.facebook.com/petbangla', 'Facebook link should be assigned to facebook');
assert.ok(fbLead.id, 'extractFromDetailPanel must assign a lead ID');

const mockWebPane = {
  getAttribute: (attr) => (attr === 'aria-label' ? 'Pet Bangla Web' : null),
  querySelector: (sel) => {
    if (sel === 'h1') return { textContent: 'Pet Bangla Web' };
    if (sel.includes('authority')) return { href: 'http://petbangla.com/', getAttribute: () => 'http://petbangla.com/' };
    return null;
  },
  querySelectorAll: () => [],
  textContent: '',
};
const webLead = extractFromDetailPanel(mockWebPane);
assert.strictEqual(webLead.website, 'http://petbangla.com/', 'Regular website should be assigned to website');
assert.strictEqual(webLead.facebook, undefined, 'Regular website should not populate facebook');
assert.ok(webLead.id, 'extractFromDetailPanel must assign a lead ID');

// Multi-social separation tests (Instagram, LinkedIn, WhatsApp)
const mockMultiSocialPane = {
  getAttribute: (attr) => (attr === 'aria-label' ? 'Multi Social Shop' : null),
  querySelector: (sel) => {
    if (sel === 'h1') return { textContent: 'Multi Social Shop' };
    if (sel.includes('authority')) return { href: 'https://www.instagram.com/multisocial', getAttribute: () => 'https://www.instagram.com/multisocial' };
    return null;
  },
  querySelectorAll: (sel) => {
    if (sel === 'a[href]') {
      return [
        { href: 'https://www.linkedin.com/company/multisocial', getAttribute: () => 'https://www.linkedin.com/company/multisocial' },
        { href: 'https://wa.me/8801700000000', getAttribute: () => 'https://wa.me/8801700000000' },
      ];
    }
    return [];
  },
  textContent: '',
};
const msLead = extractFromDetailPanel(mockMultiSocialPane);
assert.strictEqual(msLead.website, '', 'Social profile in authority link must leave website empty');
assert.strictEqual(msLead.instagram, 'https://www.instagram.com/multisocial');
assert.strictEqual(msLead.linkedin, 'https://www.linkedin.com/company/multisocial');
assert.strictEqual(msLead.whatsapp, 'https://wa.me/8801700000000');
assert.ok(msLead.id, 'Multi-social lead must have an ID');

// 12. Multi-Platform URL Generation & Platform Detection
console.log('Testing platform URL generation & detectPlatform...');
function buildPlatformSearchUrl(platform, query) {
  const cleanQ = encodeURIComponent(query.trim());
  switch (platform) {
    case 'Facebook':
      return `https://www.facebook.com/search/pages/?q=${cleanQ}`;
    case 'LinkedIn':
      return `https://www.linkedin.com/search/results/companies/?keywords=${cleanQ}`;
    case 'Instagram':
      return `https://www.instagram.com/explore/tags/${cleanQ.replace(/%20|\+/g, '')}/`;
    case 'Google Maps':
    default:
      return `https://www.google.com/maps/search/${cleanQ}/`;
  }
}

assert.strictEqual(
  buildPlatformSearchUrl('Google Maps', 'pet shop mirpur'),
  'https://www.google.com/maps/search/pet%20shop%20mirpur/'
);
assert.strictEqual(
  buildPlatformSearchUrl('Facebook', 'pet shop mirpur'),
  'https://www.facebook.com/search/pages/?q=pet%20shop%20mirpur'
);
assert.strictEqual(
  buildPlatformSearchUrl('LinkedIn', 'software dhaka'),
  'https://www.linkedin.com/search/results/companies/?keywords=software%20dhaka'
);
assert.strictEqual(
  buildPlatformSearchUrl('Instagram', 'dhaka bakery'),
  'https://www.instagram.com/explore/tags/dhakabakery/'
);

// detectPlatform testing
assert.strictEqual(detectPlatform('https://www.google.com/maps/search/pet+shop'), 'Google Maps');
assert.strictEqual(detectPlatform('https://www.facebook.com/search/pages/?q=test'), 'Facebook');
assert.strictEqual(detectPlatform('https://www.linkedin.com/search/results/companies/'), 'LinkedIn');
assert.strictEqual(detectPlatform('https://www.instagram.com/explore/tags/food/'), 'Instagram');
assert.strictEqual(detectPlatform('https://example.com'), 'Google Maps');

// 13. Facebook Page Scraper: cleanFacebookPageUrl & unwrapFacebookOutboundUrl
console.log('Testing Facebook URL cleaners...');
assert.strictEqual(
  cleanFacebookPageUrl('https://www.facebook.com/PetBanglaOfficial/?ref=search&__tn__=%2Cd'),
  'https://www.facebook.com/PetBanglaOfficial'
);
assert.strictEqual(
  cleanFacebookPageUrl('/pages/category/Pet-Bangla-12345/'),
  'https://www.facebook.com/pages/category/Pet-Bangla-12345'
);
assert.strictEqual(
  cleanFacebookPageUrl('https://www.facebook.com/profile.php?id=100088991234&sk=about'),
  'https://www.facebook.com/profile.php?id=100088991234'
);
assert.strictEqual(
  unwrapFacebookOutboundUrl('https://l.facebook.com/l.php?u=https%3A%2F%2Fpetbangla.com%2Fshop&h=AT123'),
  'https://petbangla.com/shop'
);

// 14. extractFromFacebookCard Mock Testing
console.log('Testing extractFromFacebookCard...');
const mockFbCardWithoutWeb = {
  textContent: 'Pet Bangla Mirpur\nPet store · Mirpur 10, Dhaka · 01784000999\n15K followers',
  querySelector: (sel) => {
    if (sel.includes('heading') || sel === 'h2, h3, [role="heading"]') {
      return { textContent: 'Pet Bangla Mirpur' };
    }
    return null;
  },
  querySelectorAll: (sel) => {
    if (sel === 'a[href]') {
      return [
        {
          href: 'https://www.facebook.com/petbanglamirpur',
          getAttribute: (attr) => (attr === 'href' ? 'https://www.facebook.com/petbanglamirpur' : null),
          querySelector: () => null,
        },
      ];
    }
    if (sel.includes('span[dir="auto"]')) {
      return [
        { textContent: 'Pet store · Mirpur 10, Dhaka · 01784000999' },
      ];
    }
    return [];
  },
};

const extractedFbLead1 = extractFromFacebookCard(mockFbCardWithoutWeb);
assert.ok(extractedFbLead1, 'Should extract FB lead');
assert.strictEqual(extractedFbLead1.name, 'Pet Bangla Mirpur');
assert.strictEqual(extractedFbLead1.source, 'Facebook');
assert.strictEqual(extractedFbLead1.phone, '01784000999');
assert.strictEqual(extractedFbLead1.facebook, 'https://www.facebook.com/petbanglamirpur');
assert.strictEqual(extractedFbLead1.website, '', 'Should preserve website as empty when none present');
assert.strictEqual(extractedFbLead1.address, 'Mirpur 10, Dhaka');

// FB Card with external website
const mockFbCardWithWeb = {
  textContent: 'Pet Bangla Official\nPet service · 01711223344 · info@petbangla.com',
  querySelector: (sel) => {
    if (sel.includes('heading') || sel === 'h2, h3, [role="heading"]') {
      return { textContent: 'Pet Bangla Official' };
    }
    return null;
  },
  querySelectorAll: (sel) => {
    if (sel === 'a[href]') {
      return [
        {
          href: 'https://www.facebook.com/petbanglaofficial',
          getAttribute: (attr) => (attr === 'href' ? 'https://www.facebook.com/petbanglaofficial' : null),
          querySelector: () => null,
        },
        {
          href: 'https://l.facebook.com/l.php?u=https%3A%2F%2Fpetbangla.com',
          getAttribute: (attr) => (attr === 'href' ? 'https://l.facebook.com/l.php?u=https%3A%2F%2Fpetbangla.com' : null),
          querySelector: () => null,
        },
      ];
    }
    return [];
  },
};
const extractedFbLead2 = extractFromFacebookCard(mockFbCardWithWeb);
assert.ok(extractedFbLead2);
assert.strictEqual(extractedFbLead2.website, 'https://petbangla.com');
assert.strictEqual(extractedFbLead2.email, 'info@petbangla.com');
assert.strictEqual(extractedFbLead2.phone, '01711223344');

// 15. Source Filtering in Lead List
console.log('Testing Source filtering logic...');
const mixedLeads = [
  { id: '1', name: 'Shop 1', source: 'Google Maps', phone: '01711111111', website: 'https://s1.com' },
  { id: '2', name: 'Shop 2', source: 'Google Maps', phone: '01722222222', website: '' },
  { id: '3', name: 'Shop 3', source: 'Facebook', phone: '01733333333', website: '' },
  { id: '4', name: 'Shop 4', source: 'Facebook', phone: '01744444444', website: 'https://s4.com' },
  { id: '5', name: 'Shop 5', source: 'LinkedIn', phone: '01755555555', website: 'https://s5.com' },
];

function applyFilters(leads, { filterSource = 'ALL', filterNoWebsiteOnly = false, filterText = '' } = {}) {
  const term = filterText.toLowerCase().trim();
  return leads.filter((lead) => {
    if (filterSource !== 'ALL' && lead.source !== filterSource) return false;
    if (filterNoWebsiteOnly && lead.website) return false;
    if (!term) return true;
    return (
      (lead.name || '').toLowerCase().includes(term) ||
      (lead.phone || '').toLowerCase().includes(term)
    );
  });
}

assert.strictEqual(applyFilters(mixedLeads, { filterSource: 'ALL' }).length, 5);
assert.strictEqual(applyFilters(mixedLeads, { filterSource: 'Facebook' }).length, 2);
assert.strictEqual(applyFilters(mixedLeads, { filterSource: 'Google Maps' }).length, 2);
assert.strictEqual(applyFilters(mixedLeads, { filterSource: 'LinkedIn' }).length, 1);
assert.strictEqual(applyFilters(mixedLeads, { filterSource: 'Facebook', filterNoWebsiteOnly: true }).length, 1);
assert.strictEqual(applyFilters(mixedLeads, { filterSource: 'Google Maps', filterNoWebsiteOnly: true }).length, 1);

// 16. Deduplication Across Mixed Sources in the Same Search Group
console.log('Testing deduplication across mixed sources...');
const existingLeads = [
  { id: 'lead-m1', name: 'Pet Bangla', source: 'Google Maps', phone: '01784000999', email: '', website: 'http://petbangla.com' },
];

// Lead from Facebook with matching phone digits
const duplicateIncomingLead = {
  id: 'lead-fb1',
  name: 'Pet Bangla Official Facebook',
  source: 'Facebook',
  phone: '+880 1784-000999',
  email: 'contact@petbangla.com',
  website: '',
};

const dupIdx = findDuplicateIndex(duplicateIncomingLead, existingLeads);
assert.strictEqual(dupIdx, 0, 'findDuplicateIndex must identify matching phone digits across Google Maps and Facebook');

console.log('All tests passed successfully!');
