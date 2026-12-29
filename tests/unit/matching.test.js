'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const matchingService = require('../../src/services/matchingService');

test('Matching Engine: high similarity for matching Samsung phone in Faridpur', () => {
  const lost = {
    category_id: 1,
    item_name: 'Black Samsung Galaxy A54 Smartphone',
    brand: 'Samsung',
    model: 'Galaxy A54',
    color: 'Black',
    description: 'Lost matte black Samsung Galaxy A54 with dark silicone case near Faridpur Bus Terminal',
    unique_characteristics: 'Tiny crack bottom left screen protector blue sticker',
    division_id: 1,
    district_id: 2,
    upazila_id: 9,
    approximate_location: 'Faridpur Bus Terminal Ticket Counter',
    latitude: 23.6075,
    longitude: 89.8432,
    lost_date: '2026-12-20',
    lost_time: '18:30'
  };

  const found = {
    category_id: 1,
    item_name: 'Samsung Galaxy A54 Phone',
    brand: 'Samsung',
    model: 'Galaxy A54',
    color: 'Black',
    description: 'Found black Samsung smartphone in silicone case near Faridpur Bus Terminal bench',
    unique_characteristics: null,
    division_id: 1,
    district_id: 2,
    upazila_id: 9,
    approximate_location: 'Faridpur Bus Terminal Waiting Area',
    latitude: 23.6071,
    longitude: 89.8428,
    found_date: '2026-12-20',
    found_time: '19:15'
  };

  const result = matchingService.calculateMatch(lost, found);
  assert.ok(result.matchScore >= 75, `Expected high score >= 75, got ${result.matchScore}`);
  assert.ok(result.matchedAttributes.includes('Category'));
  assert.ok(result.matchedAttributes.includes('Brand'));
  assert.ok(result.matchedAttributes.includes('Color'));
  assert.equal(result.conflictingAttributes.length, 0);
});

test('Matching Engine: detects conflicting category, brand, color, and impossible date', () => {
  const lost = {
    category_id: 1,
    item_name: 'Apple iPhone 15',
    brand: 'Apple',
    model: 'iPhone 15',
    color: 'White',
    description: 'Lost white iPhone 15 in Dhaka',
    division_id: 1,
    district_id: 1,
    approximate_location: 'Dhanmondi',
    lost_date: '2026-12-25'
  };

  const found = {
    category_id: 5,
    item_name: 'Black Dell Laptop',
    brand: 'Dell',
    model: 'XPS 13',
    color: 'Black',
    description: 'Found black Dell laptop in Sylhet',
    division_id: 6,
    district_id: 50,
    approximate_location: 'Zindabazar',
    found_date: '2026-12-10' // Found 15 days BEFORE lost
  };

  const result = matchingService.calculateMatch(lost, found);
  assert.ok(result.matchScore <= 20, `Expected low score <= 20, got ${result.matchScore}`);
  assert.ok(result.conflictingAttributes.some((c) => c.includes('Category')));
  assert.ok(result.conflictingAttributes.some((c) => c.includes('Brand')));
  assert.ok(result.conflictingAttributes.some((c) => c.includes('Date')));
});

test('Matching Engine: handles missing optional attributes gracefully and reproducibly', () => {
  const lost = {
    category_id: 2,
    item_name: 'Leather Wallet',
    brand: null,
    model: null,
    color: 'Brown',
    description: 'Lost brown leather wallet at Shahbagh Mor',
    division_id: 1,
    district_id: 1,
    approximate_location: 'Shahbagh Mor',
    lost_date: '2026-12-22'
  };

  const found = {
    category_id: 2,
    item_name: 'Brown Leather Wallet',
    brand: null,
    model: null,
    color: 'Brown',
    description: 'Found leather wallet near Shahbagh',
    division_id: 1,
    district_id: 1,
    approximate_location: 'Shahbagh',
    found_date: '2026-12-23'
  };

  const r1 = matchingService.calculateMatch(lost, found);
  const r2 = matchingService.calculateMatch(lost, found);
  assert.equal(r1.matchScore, r2.matchScore, 'Match scores must be strictly deterministic');
  assert.ok(r1.missingAttributes.includes('Brand'));
  assert.ok(r1.missingAttributes.includes('Model'));
  assert.ok(r1.matchScore >= 60, `Expected solid score for matching wallet, got ${r1.matchScore}`);
});
