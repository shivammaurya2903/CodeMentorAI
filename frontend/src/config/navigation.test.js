import { describe, expect, test } from 'vitest';
import { V2_NAV_ITEMS } from './navigation';

describe('V2 navigation', () => {
  test('exposes the 13 required product areas with unique routes', () => {
    expect(V2_NAV_ITEMS).toHaveLength(13);
    const routes = V2_NAV_ITEMS.map((item) => item.to);
    expect(new Set(routes).size).toBe(13);
    expect(routes).toEqual(expect.arrayContaining([
      '/', '/workspace', '/review', '/pulls', '/security', '/architecture',
      '/performance', '/fixes', '/mentor', '/learning', '/debt', '/analytics', '/settings',
    ]));
  });
});
