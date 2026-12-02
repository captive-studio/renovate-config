import { describe, test, expect } from 'vitest';
import baseJSON from '../base.json';
import applicationJSON from '../application.json';
import applicationLegacyJSON from '../applicationLegacy.json';
import libraryJSON from '../library.json';
import digestJSON from '../preset/digest.json';
import minimumReleaseAgeJSON from '../preset/minimumReleaseAge.json';
import expoJSON from '../preset/expo.json';
import ghcrJSON from '../preset/ghcr.json';
import commitJSON from '../preset/commit.json';
import setupRubyJSON from '../preset/setupRuby.json';
import securityOnlyJSON from '../preset/securityOnly.json';
import { resolvedPackageRules, targetsNamespace } from './resolved-config';
import { parsePreset } from './published-presets';

describe('Configuration snapshot', () => {
  test('base.json', () => {
    expect(baseJSON).toMatchSnapshot();
  });
  test('application.json', () => {
    expect(applicationJSON).toMatchSnapshot();
  });
  test('applicationLegacy.json', () => {
    expect(applicationLegacyJSON).toMatchSnapshot();
  });
  test('library.json', () => {
    expect(libraryJSON).toMatchSnapshot();
  });
});

describe('Minimum release age', () => {
  test('does not delay digest updates of our captive-studio images', () => {
    expect(digestJSON.packageRules).toContainEqual(
      expect.objectContaining({
        matchUpdateTypes: ['digest', 'pinDigest'],
        matchPackageNames: ['captive-studio/**', 'ghcr.io/captive-studio/**'],
        minimumReleaseAge: null,
      }),
    );
  });

  test.each([[['lockFileMaintenance']], [['digest', 'pinDigest']]])(
    'does not require timestamps for %j, whose branch check never gets one',
    (matchUpdateTypes) => {
      expect(digestJSON.packageRules).toContainEqual(
        expect.objectContaining({ matchUpdateTypes, minimumReleaseAgeBehaviour: 'timestamp-optional' }),
      );
    },
  );

  test.each([
    ['patch', '2 days'],
    ['minor', '2 days'],
    ['major', '7 days'],
  ])('delays %s updates of every dependency by %s, strictly', (updateType, minimumReleaseAge) => {
    expect(minimumReleaseAgeJSON.packageRules).toContainEqual({
      matchUpdateTypes: [updateType],
      minimumReleaseAge,
    });
  });
});

describe('Vulnerability alerts', () => {
  test('ships security fixes without release delay and automerges them', () => {
    expect(baseJSON.osvVulnerabilityAlerts).toBe(true);
    expect(baseJSON.vulnerabilityAlerts).toMatchObject({ minimumReleaseAge: null, automerge: true });
  });

  test('securityOnly updates nothing but vulnerable dependencies, automerged without delay', () => {
    expect(securityOnlyJSON.extends).toEqual(['security:only-security-updates']);
    expect(securityOnlyJSON.vulnerabilityAlerts).toEqual({ minimumReleaseAge: null, automerge: true });
  });

  test('securityOnly merges by itself, without the repository auto-merge setting', () => {
    expect(securityOnlyJSON.platformAutomerge).toBe(false);
  });
});

describe('setup-ruby', () => {
  test('follows ruby/setup-ruby without delay, in a single PR, so it knows a Ruby before .ruby-version moves to it', () => {
    expect(setupRubyJSON.packageRules).toEqual([
      { matchDepNames: ['ruby/setup-ruby'], minimumReleaseAge: null, separateMultipleMinor: false, automerge: true },
    ]);
  });

  test('is applied after the release age delay and the minor split it overrides', () => {
    const extendsList = baseJSON.extends;
    const index = (preset: string) => extendsList.findIndex((entry) => entry.endsWith(preset));
    expect(index('//preset/setupRuby')).toBeGreaterThan(index('//preset/minimumReleaseAge'));
    expect(index('//preset/setupRuby')).toBeGreaterThan(index(':separateMultipleMinorReleases'));
  });
});

describe('Internal checks', () => {
  test('does not open a branch while an internal check such as the release age is pending', () => {
    expect(baseJSON).toHaveProperty('internalChecksFilter', 'strict');
  });
});

describe('GHCR', () => {
  test('exempts only our own GHCR images from the release age delay', () => {
    expect(ghcrJSON.packageRules.map(({ description: _, ...rule }) => rule)).toEqual([
      { matchPackageNames: ['ghcr.io/captive-studio/**'], minimumReleaseAge: null },
    ]);
  });
});

describe('Expo preset', () => {
  test('does not update React Native packages locked by the Expo SDK', () => {
    expect(expoJSON.packageRules).toContainEqual(
      expect.objectContaining({
        matchPackageNames: ['@react-native/**'],
        enabled: false,
      }),
    );
  });

  test('groups Expo SDK minor/patch updates, jest-expo included', () => {
    expect(expoJSON.packageRules).toContainEqual(
      expect.objectContaining({
        matchPackageNames: expect.arrayContaining(['jest-expo']),
        matchUpdateTypes: ['minor', 'patch'],
        groupName: 'Expo SDK',
      }),
    );
  });

  test('opens Expo SDK minor/patch PRs even when red PRs fill the concurrent limit', () => {
    expect(expoJSON.packageRules).toContainEqual(
      expect.objectContaining({
        matchPackageNames: expect.arrayContaining(['jest-expo']),
        matchUpdateTypes: ['minor', 'patch'],
        prConcurrentLimit: 0,
      }),
    );
  });

  test('does not update babel-preset-expo, locked by the Expo SDK', () => {
    expect(expoJSON.packageRules).toContainEqual(
      expect.objectContaining({
        description: 'Ne pas mettre à jour les deps verrouillées par Expo',
        matchPackageNames: expect.arrayContaining(['babel-preset-expo']),
        enabled: false,
      }),
    );
  });

  // Une règle `enabled: false` sans matchUpdateTypes écarte le paquet avant la recherche de versions :
  // aucune règle par type de montée ne peut ensuite le réactiver.
  test('disables jest-expo for major updates only', () => {
    const disabling = expoJSON.packageRules.filter(
      (rule) => rule.enabled === false && rule.matchPackageNames?.includes('jest-expo'),
    );
    expect(disabling.map((rule) => rule.matchUpdateTypes)).toEqual([['major']]);
  });
});

describe('Expo rules stay out of the common presets', () => {
  test.each(['application.json', 'library.json'])('%s does not disable any @babel/* package', (file) => {
    expect(resolvedPackageRules(file).filter((rule) => rule.enabled === false && targetsNamespace(rule, '@babel/'))).toEqual([]);
  });

  test.each(['application.json', 'library.json'])('%s does not set a rangeStrategy on @react-navigation/*', (file) => {
    expect(resolvedPackageRules(file).filter((rule) => 'rangeStrategy' in rule && targetsNamespace(rule, '@react-navigation/'))).toEqual([]);
  });
});

describe('Decoupling from w5s/renovate-config (ADR 0007)', () => {
  test('base.json extends no w5s preset', () => {
    expect(baseJSON.extends.filter((preset) => preset.includes('w5s/'))).toEqual([]);
  });

  test('base.json takes over w5s:_base where it stood: before our presets, whose rules must win', () => {
    const captive = (preset: string) => `github>captive-studio/renovate-config//preset/${preset}`;
    expect(baseJSON.extends.slice(0, 16)).toEqual([
      ':ignoreModulesAndTests',
      ':semanticPrefixFixDepsChoreOthers',
      'helpers:disableTypesNodeMajor',
      'helpers:pinGitHubActionDigests',
      'docker:pinDigests',
      'mergeConfidence:age-confidence-badges',
      'replacements:all',
      'workarounds:all',
      'helpers:githubDigestChangelogs',
      'helpers:goXPackagesChangelogLink',
      'helpers:goXPackagesNameLink',
      captive('labels'),
      captive('security'),
      captive('ignore'),
      captive('defaults'),
      captive('commit'),
    ]);
    expect(baseJSON.extends.indexOf(':pinAllExceptPeerDependencies')).toBeGreaterThan(baseJSON.extends.indexOf(captive('defaults')));
  });

  test('preset/commit keeps the gitmoji w5s gave, before our own rules', () => {
    expect(commitJSON.packageRules.slice(0, 3)).toEqual([
      { matchUpdateTypes: ['digest', 'bump'], commitMessagePrefix: '🔖' },
      { matchDepTypes: ['devDependencies', 'pnpm.catalog.dev'], commitMessagePrefix: '🔨' },
      { matchCategories: ['ci'], commitMessagePrefix: '👷' },
    ]);
    expect(commitJSON.lockFileMaintenance).toEqual({ commitMessagePrefix: '🔨' });
  });

  test('preset/labels labels dependency PRs as w5s did', () => {
    expect(parsePreset('preset/labels.json')).toMatchObject({
      labels: ['dependencies'],
      vulnerabilityAlerts: { addLabels: ['dependencies:security'] },
    });
  });

  test('preset/security delays every update by 2 days by default, except digests and lock file maintenance', () => {
    expect(parsePreset('preset/security.json')).toMatchObject({
      minimumReleaseAge: '2 days',
      vulnerabilityAlerts: { schedule: [] },
      lockFileMaintenance: { minimumReleaseAge: null },
      packageRules: [{ matchUpdateTypes: ['digest', 'pinDigest'], minimumReleaseAge: null }],
    });
  });

  test('preset/ignore ignores the paths w5s ignored', () => {
    expect(parsePreset('preset/ignore.json').ignorePaths).toEqual([
      '**/node_modules/**',
      '**/bower_components/**',
      '**/vendor/**',
      '**/examples/**',
      '**/__tests__/**',
      '**/test/**',
      '**/tests/**',
      '**/__fixtures__/**',
      '**/.make/**',
      '**/.modules/**',
      'android/**',
      'ios/**',
    ]);
  });

  test('preset/defaults keeps the defaults w5s:_base set', () => {
    expect(parsePreset('preset/defaults.json')).toMatchObject({
      automerge: false,
      forkProcessing: 'disabled',
      ignoreUnstable: true,
      lockFileMaintenance: { enabled: true },
      prCreation: 'immediate',
      rangeStrategy: 'auto',
      rebaseWhen: 'auto',
      separateMajorMinor: true,
      separateMinorPatch: true,
    });
  });
});
