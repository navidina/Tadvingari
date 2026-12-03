import { describe, expect, it } from 'vitest';
import { createProviders } from '../src/index';

describe('ai skeleton', () => {
  it('exports createProviders', () => {
    expect(typeof createProviders).toBe('function');
  });
});
