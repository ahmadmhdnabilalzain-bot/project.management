import { describe, expect, it } from 'vitest';
import { addressFromScan, ConnectError, discover, originOf } from './installation';
import { fakeFetch, INSTALLATION, json } from './testing';

const answer = {
  issuer: INSTALLATION.issuer,
  clientId: 'pm-mobile',
  minimumAppVersion: '0.2.0',
};
const problemOf = async (work: Promise<unknown>) =>
  work.then(
    () => 'accepted',
    (error: unknown) => (error instanceof ConnectError ? error.problem : 'other'),
  );

describe('the address a person types', () => {
  it.each([
    ['site.example.test', 'https://site.example.test'],
    ['  https://site.example.test/app/home?x=1 ', 'https://site.example.test'],
    ['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
  ])('%s is %s', (typed, origin) => {
    expect(originOf(typed)).toBe(origin);
  });

  it.each([
    ['http://site.example.test', 'insecure'],
    ['ftp://site.example.test', 'insecure'],
    ['https://someone:pw@site.example.test', 'address'],
    ['not an address', 'address'],
    ['', 'address'],
  ])('%j is refused as %s', (typed, problem) => {
    expect(() => originOf(typed)).toThrow(expect.objectContaining({ problem }) as Error);
  });
});

describe('what the camera reads', () => {
  it.each([
    ['https://site.example.test', 'https://site.example.test'],
    ['  https://site.example.test/app/?token=abc#x ', 'https://site.example.test'],
  ])('%j is the address %s and nothing more', (read, origin) => {
    expect(addressFromScan(read)).toBe(origin);
  });

  // A code is not typed by the person: only a whole web address is taken from it.
  it.each([
    ['site.example.test', 'address'],
    ['WIFI:S:office;T:WPA;P:x;;', 'address'],
    ['javascript:alert(1)', 'address'],
    [`https://site.example.test/${'a'.repeat(2000)}`, 'address'],
    ['http://site.example.test', 'insecure'],
    ['https://someone:pw@site.example.test', 'address'],
  ])('%j is refused as %s', (read, problem) => {
    expect(() => addressFromScan(read)).toThrow(expect.objectContaining({ problem }) as Error);
  });
});

describe('asking an installation', () => {
  const ask = (response: Response | null, version = '0.2.0') =>
    discover(fakeFetch(() => response).fetch, 'site.example.test', version);

  it('keeps the origin the person typed', async () => {
    await expect(ask(json(answer))).resolves.toMatchObject({
      origin: 'https://site.example.test',
      clientId: 'pm-mobile',
    });
  });

  it.each([
    ['has no phone app', json({}, 404), 'no-phones'],
    ['does not answer', null, 'unreachable'],
    ['is not one of ours', json({ hello: 1 }), 'unreachable'],
    [
      'names an insecure sign-in',
      json({ ...answer, issuer: 'http://id.example.test' }),
      'insecure',
    ],
  ])('says so when the server %s', async (_name, response, problem) => {
    await expect(problemOf(ask(response))).resolves.toBe(problem);
  });

  it('turns away an app older than the installation serves', async () => {
    await expect(problemOf(ask(json(answer), '0.1.9'))).resolves.toBe('outdated');
    await expect(problemOf(ask(json(answer), '0.10.0'))).resolves.toBe('accepted');
  });
});
