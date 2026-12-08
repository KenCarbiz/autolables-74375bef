import { describe, expect, it } from 'vitest';
import { marketFactsBesideAssessment, pageSpecificationRows } from './pageView';
import type { PassportData } from '../passportV2Data';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const data = (overrides: Partial<PassportData> = {}): PassportData => ({
  marketBasisWeak: false, marketLow: 30000, marketAvg: 33000, marketHigh: 36000,
  marketCheckedAt: new Date(NOW).toISOString(), dom: 12,
  marketMeta: { avgDom: 34, daysSupply: 45, analyzedCount: 12, similarCount: 20, radius: 250, cohort: null },
  ...overrides,
} as PassportData);

describe('desktop market facts retain subject and cohort meanings', () => {
  it('keeps both days-on-market values, supply, scope, estimate labels and freshness', () => {
    const view = marketFactsBesideAssessment(data(), true, 'unavailable', NOW);
    expect(view.daysListed).toEqual({ value: 12, caption: 'this car, per listing feed' });
    expect(view.comparableDaysListed).toEqual({ value: 34, caption: 'average, comparable listings' });
    expect(view.marketDaysSupply?.value).toBe(45);
    expect(view.sample).toEqual({ label: 'Listings analyzed', count: 12, caption: 'of 20 matches, within 250 mi' });
    expect(view.averageLabel).toBe('Provider price estimate for this VIN');
    expect(view.freshness?.state).toBe('current');
    expect(view.pricePosition).toBeNull();
    expect(view.vsMarket).toBeNull();
  });
  it('keeps explicit zero days, rather than substituting the cohort average', () => {
    expect(marketFactsBesideAssessment(data({ dom: 0 }), true, 'unavailable', NOW).daysListed?.value).toBe(0);
  });
  it.each([null, -1, NaN, Infinity])('does not publish an invalid average %s', (avgDom) => {
    const d = data(); d.marketMeta.avgDom = avgDom;
    expect(marketFactsBesideAssessment(d, true, 'unavailable', NOW).comparableDaysListed).toBeNull();
  });
  it.each([
    data({ marketCheckedAt: '2026-11-01T00:00:00Z' }),
    data({ marketCheckedAt: null }),
    data({ marketBasisWeak: true }),
  ])('does not release added facts through an unavailable market', (d) => {
    const v = marketFactsBesideAssessment(d, true, 'unavailable', NOW);
    expect(v.unavailable).toBe(true);
    expect(v.comparableDaysListed ?? null).toBeNull();
    expect(v.range).toBeNull();
  });
  it('preserves publication suppression', () => {
    expect(marketFactsBesideAssessment(data(), false, 'withheld', NOW)).toMatchObject({ unavailable: true, unavailableMessage: 'withheld', range: null });
  });
});

describe('desktop specifications use normalized Passport rows', () => {
  it('adds the normalized seating, horsepower and EPA range and deduplicates labels', () => {
    expect(pageSpecificationRows({
      specRows: [['Engine', '2.0L I4'], ['Exterior Color', 'Black']],
      keySpecs: [['Engine', '2.0L I4'], ['Seats', '7-Passenger'], ['Horsepower', '250 HP'], ['EPA Range', '300 mi']],
    })).toEqual([
      { label: 'Engine', value: '2.0L I4' }, { label: 'Exterior Color', value: 'Black' },
      { label: 'Seating', value: '7 seats' }, { label: 'Horsepower', value: '250 HP' }, { label: 'EPA Range', value: '300 mi' },
    ]);
  });
  it.each(['0-Passenger', '99-Passenger', 'third row windows', '7 or 8 seats', '', 'unknown'])('never turns %s into a seating claim', (value) => {
    expect(pageSpecificationRows({ specRows: [], keySpecs: [['Seats', value]] })).toEqual([]);
  });
});
