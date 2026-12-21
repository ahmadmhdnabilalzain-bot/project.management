import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createAppNavRegistry } from './navigation';
import { createAppRouter } from './router';

/**
 * Routes come from route entries, so the router has no static union of paths and a mistyped
 * `to` no longer fails typecheck. These tests are the compensating check: every link target
 * written in the code must be a route the router has.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/** True when `target` matches one of the route patterns, with `$param` segments as wildcards. */
function matchesARoute(target: string, patterns: readonly string[]): boolean {
  const path = (target.split(/[?#]/)[0] ?? '').replace(/(.)\/$/, '$1');
  const segments = path.split('/');
  return patterns.some((pattern) => {
    const parts = pattern.replace(/(.)\/$/, '$1').split('/');
    return (
      parts.length === segments.length &&
      parts.every((part, index) => part.startsWith('$') || part === segments[index])
    );
  });
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** String literals written as `to="/x"`, `to='/x'` or `to: '/x'`. */
function linkLiterals(source: string): string[] {
  return [...source.matchAll(/\bto(?:=|:\s*)["'](\/[^"']*)["']/g)].map((m) => m[1] ?? '');
}

describe('matchesARoute', () => {
  const routes = ['/', '/status', '/projects/$projectId', '/projects/$projectId/rfis'];

  it.each([
    ['the root', '/'],
    ['a fixed path', '/status'],
    ['a path with a project id', '/projects/p-1/rfis'],
    ['a nav path that still names $projectId', '/projects/$projectId/rfis'],
    ['a path with a query', '/status?x=1'],
    ['a path with a trailing slash', '/status/'],
  ])('matches_%s', (_name, target) => {
    expect(matchesARoute(target, routes)).toBe(true);
  });

  it.each([
    ['an unknown path', '/nope'],
    ['a longer path', '/status/extra'],
    ['a project path with no such page', '/projects/p-1/nothing'],
  ])('rejects_%s', (_name, target) => {
    expect(matchesARoute(target, routes)).toBe(false);
  });
});

describe('link targets', () => {
  const patterns = Object.keys(createAppRouter().routesByPath);

  it('are_routes_for_every_navigation_entry', () => {
    const missing = createAppNavRegistry()
      .entries()
      .filter((entry) => !matchesARoute(entry.to, patterns))
      .map((entry) => `${entry.id}: ${entry.to}`);
    expect(missing, 'a nav entry links to a path that no route entry defines').toEqual([]);
  });

  it('are_routes_for_every_to_string_literal_in_the_source', () => {
    const missing = sourceFiles(SRC).flatMap((file) =>
      linkLiterals(readFileSync(file, 'utf8'))
        .filter((target) => !matchesARoute(target, patterns))
        .map((target) => `${relative(SRC, file)}: ${target}`),
    );
    expect(missing, 'a to="..." literal names a path that no route entry defines').toEqual([]);
  });

  it('finds_the_literals_it_is_meant_to_check', () => {
    expect(linkLiterals(`<Link to="/a">x</Link> {to: '/b'} to={dynamic}`)).toEqual(['/a', '/b']);
  });
});
