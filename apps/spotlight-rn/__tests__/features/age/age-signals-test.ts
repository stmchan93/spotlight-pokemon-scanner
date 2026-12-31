import { resolveAgeAccess } from '@/features/age/age-signals';

describe('resolveAgeAccess', () => {
  it.each([
    // iOS has no lower bound under the first age; Play sends 0-12.
    [{ status: 'shared', upper: 12 }, 'blocked'],
    [{ status: 'shared', upper: 13 }, 'blocked'],
    [{ status: 'shared', lower: 0, upper: 12 }, 'blocked'],
    [{ status: 'shared', lower: 13, upper: 15 }, 'limited'],
    [{ status: 'shared', lower: 16, upper: 17 }, 'limited'],
    [{ status: 'shared', lower: 18 }, 'adult'],
    [{ status: 'shared', lower: 18, upper: null }, 'adult'],
    // Shared but empty: treat as a minor, never as an adult.
    [{ status: 'shared', lower: null, upper: null }, 'limited'],
    [{ status: 'declined' }, 'limited'],
    [{ status: 'notRequired' }, 'exempt'],
    [{ status: 'unavailable' }, 'unknown'],
  ] as const)('%j -> %s', (result, expected) => {
    expect(resolveAgeAccess(result)).toBe(expected);
  });
});
