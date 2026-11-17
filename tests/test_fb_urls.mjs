import assert from 'node:assert';
import {
  parseFbPageUrl,
  isPageLikeUrl,
  isFacebookSystemLink,
  cleanFacebookPageUrl,
} from '@/content/facebookScraper';

console.log('--- Running Facebook URL Parser & System Link Tests ---');

const acceptedCases = [
  {
    url: 'https://www.facebook.com/photographybd',
    expectedKey: 'slug:photographybd',
    expectedCanonical: 'https://www.facebook.com/photographybd',
  },
  {
    url: 'https://www.facebook.com/watchzone.bd',
    expectedKey: 'slug:watchzone.bd',
    expectedCanonical: 'https://www.facebook.com/watchzone.bd',
  },
  {
    url: 'https://www.facebook.com/helpinghands.dhaka',
    expectedKey: 'slug:helpinghands.dhaka',
    expectedCanonical: 'https://www.facebook.com/helpinghands.dhaka',
  },
  {
    url: 'https://www.facebook.com/adsagencybd',
    expectedKey: 'slug:adsagencybd',
    expectedCanonical: 'https://www.facebook.com/adsagencybd',
  },
  {
    url: 'https://www.facebook.com/eventsbd/about',
    expectedKey: 'slug:eventsbd',
    expectedCanonical: 'https://www.facebook.com/eventsbd',
  },
  {
    url: 'https://www.facebook.com/reelcafe',
    expectedKey: 'slug:reelcafe',
    expectedCanonical: 'https://www.facebook.com/reelcafe',
  },
  {
    url: 'https://www.facebook.com/profile.php?id=61570351616864&sk=about',
    expectedKey: 'id:61570351616864',
    expectedCanonical: 'https://www.facebook.com/profile.php?id=61570351616864',
  },
  {
    url: 'https://www.facebook.com/people/Vape-Club/61570351616864/',
    expectedKey: 'id:61570351616864',
    expectedCanonical: 'https://www.facebook.com/people/Vape-Club/61570351616864',
  },
  {
    url: 'https://www.facebook.com/p/Vape-Club-BD-61570351616864',
    expectedKey: 'id:61570351616864',
    expectedCanonical: 'https://www.facebook.com/p/Vape-Club-BD-61570351616864',
  },
];

for (const tc of acceptedCases) {
  const parsed = parseFbPageUrl(tc.url);
  assert.ok(parsed, `URL should be accepted as Page: ${tc.url}`);
  assert.strictEqual(parsed.key, tc.expectedKey, `Key mismatch for ${tc.url}`);
  assert.strictEqual(parsed.canonical, tc.expectedCanonical, `Canonical mismatch for ${tc.url}`);
  assert.strictEqual(isPageLikeUrl(tc.url), true, `isPageLikeUrl must be true for ${tc.url}`);
  assert.strictEqual(isFacebookSystemLink(tc.url), false, `isFacebookSystemLink must be false for ${tc.url}`);
  assert.strictEqual(cleanFacebookPageUrl(tc.url), tc.expectedCanonical);
}

const rejectedCases = [
  '/photo?fbid=1',
  '/photo/?fbid=1',
  '/watch',
  '/watch/?v=1',
  '/groups/123',
  '/events/',
  '/ads/library',
  '/help',
  '/login',
  '/search/pages?q=x',
  '/stories/123',
  '/reel/123',
  '/marketplace',
  '/hashtag/x',
  '/sharer.php?u=https://example.com',
  '/policies',
  '/privacy',
  'https://www.facebook.com/photo?fbid=1',
  'https://www.facebook.com/watch',
  'https://www.facebook.com/groups/123',
  'https://www.facebook.com/events/',
  'https://www.facebook.com/ads/library',
  'https://www.facebook.com/help',
  'https://www.facebook.com/login',
  'https://www.facebook.com/search/pages?q=x',
  'https://www.facebook.com/stories/123',
  'https://www.facebook.com/reel/123',
  'https://www.facebook.com/marketplace',
  'https://www.facebook.com/hashtag/x',
  'https://www.facebook.com/sharer.php?u=https://example.com',
  'https://www.facebook.com/policies',
  'https://www.facebook.com/privacy',
];

for (const url of rejectedCases) {
  const parsed = parseFbPageUrl(url);
  assert.strictEqual(parsed, null, `URL should be rejected: ${url}`);
  assert.strictEqual(isPageLikeUrl(url), false, `isPageLikeUrl must be false for ${url}`);
  assert.strictEqual(isFacebookSystemLink(url), true, `isFacebookSystemLink must be true for ${url}`);
  assert.strictEqual(cleanFacebookPageUrl(url), '');
}

console.log('All Facebook URL parser tests passed successfully!');
