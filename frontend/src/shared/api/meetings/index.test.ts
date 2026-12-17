import { resolveApiMode } from './index';

describe('VITE_API_MODE', () => {
  it('в разработке по умолчанию и при неизвестном значении – mock; http включается явно', () => {
    expect(resolveApiMode(undefined)).toBe('mock');
    expect(resolveApiMode('')).toBe('mock');
    expect(resolveApiMode('prod')).toBe('mock');
    expect(resolveApiMode('mock')).toBe('mock');
    expect(resolveApiMode('http')).toBe('http');
  });
  it.each([undefined, '', 'prod', 'mock', 'http'])(
    'в рабочей сборке всегда обращается к серверу при значении %s',
    (value) => {
      expect(resolveApiMode(value, true)).toBe('http');
    },
  );
});
