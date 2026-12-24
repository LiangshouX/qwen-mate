import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  resolveSettingsRoute,
  useSettingsPageState,
  type ResolvedSettingsRoute,
} from './useSettingsPageState';
import type { SettingsTab } from '../SettingsSidebar';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

interface LegacyRouteCase {
  legacy: SettingsTab;
  expected: ResolvedSettingsRoute;
}

const LEGACY_ROUTE_CASES: LegacyRouteCase[] = [
  {
    legacy: 'basic',
    expected: {
      primaryTab: 'general',
      libraryTab: 'agents',
      runtimeEnvExpanded: false,
      focusedCard: 'appearance',
    },
  },
  {
    legacy: 'other',
    expected: {
      primaryTab: 'general',
      libraryTab: 'agents',
      runtimeEnvExpanded: false,
      focusedCard: 'interaction',
    },
  },
  {
    legacy: 'providers',
    expected: {
      primaryTab: 'modelsRuntime',
      libraryTab: 'agents',
      runtimeEnvExpanded: false,
    },
  },
  {
    legacy: 'dependencies',
    expected: {
      primaryTab: 'modelsRuntime',
      libraryTab: 'agents',
      runtimeEnvExpanded: true,
    },
  },
  {
    legacy: 'commit',
    expected: {
      primaryTab: 'aiFeatures',
      libraryTab: 'agents',
      runtimeEnvExpanded: false,
      focusedCard: 'commit',
    },
  },
  {
    legacy: 'promptEnhancer',
    expected: {
      primaryTab: 'aiFeatures',
      libraryTab: 'agents',
      runtimeEnvExpanded: false,
      focusedCard: 'promptEnhancer',
    },
  },
  {
    legacy: 'agents',
    expected: {
      primaryTab: 'library',
      libraryTab: 'agents',
      runtimeEnvExpanded: false,
    },
  },
  {
    legacy: 'skills',
    expected: {
      primaryTab: 'library',
      libraryTab: 'skills',
      runtimeEnvExpanded: false,
    },
  },
  {
    legacy: 'prompts',
    expected: {
      primaryTab: 'library',
      libraryTab: 'prompts',
      runtimeEnvExpanded: false,
    },
  },
];

const renderPageState = (
  initialTab?: SettingsTab,
  initialProviderSubTab?: 'qwen' | 'cli',
) => renderHook(() => useSettingsPageState({
  initialTab,
  initialProviderSubTab,
  isCodexMode: false,
  disabledTabs: [],
}));

describe('resolveSettingsRoute legacy deep-link mapping', () => {
  it.each(LEGACY_ROUTE_CASES)('maps legacy "$legacy" onto the 6-column IA', ({ legacy, expected }) => {
    expect(resolveSettingsRoute(legacy)).toEqual(expected);
  });

  it('keeps all 6 primary tabs addressable and defaults unknown/empty routes to general', () => {
    expect(resolveSettingsRoute('general').primaryTab).toBe('general');
    expect(resolveSettingsRoute('modelsRuntime').primaryTab).toBe('modelsRuntime');
    expect(resolveSettingsRoute('aiFeatures').primaryTab).toBe('aiFeatures');
    expect(resolveSettingsRoute('mcp').primaryTab).toBe('mcp');
    expect(resolveSettingsRoute('library').primaryTab).toBe('library');
    expect(resolveSettingsRoute('usage').primaryTab).toBe('usage');
    expect(resolveSettingsRoute(undefined)).toEqual({
      primaryTab: 'general',
      libraryTab: 'agents',
      runtimeEnvExpanded: false,
    });
  });
});

describe('useSettingsPageState legacy deep-link resolution', () => {
  it.each(LEGACY_ROUTE_CASES)('hydrates useSettingsPageState for legacy "$legacy"', ({ legacy, expected }) => {
    const { result } = renderPageState(legacy);

    expect(result.current.currentTab).toBe(expected.primaryTab);
    expect(result.current.activeLibraryTab).toBe(expected.libraryTab);
    expect(result.current.runtimeEnvExpanded).toBe(expected.runtimeEnvExpanded);
    expect(result.current.focusedCard).toBe(expected.focusedCard);
  });

  it('defaults to the general tab when no initial tab is supplied', () => {
    const { result } = renderPageState();
    expect(result.current.currentTab).toBe('general');
    expect(result.current.activeLibraryTab).toBe('agents');
    expect(result.current.runtimeEnvExpanded).toBe(false);
  });

  it('expands the runtime panel when the legacy cli provider sub-tab is deep-linked', () => {
    const { result } = renderPageState('providers', 'cli');
    expect(result.current.currentTab).toBe('modelsRuntime');
    expect(result.current.runtimeEnvExpanded).toBe(true);
  });

  it('routes legacy handleTabChange targets and sub-segment updates through the same resolver', () => {
    const { result } = renderPageState();

    act(() => {
      result.current.handleTabChange('prompts');
    });
    expect(result.current.currentTab).toBe('library');
    expect(result.current.activeLibraryTab).toBe('prompts');

    act(() => {
      result.current.handleLibraryTabChange('skills');
    });
    expect(result.current.currentTab).toBe('library');
    expect(result.current.activeLibraryTab).toBe('skills');

    act(() => {
      result.current.handleTabChange('dependencies');
    });
    expect(result.current.currentTab).toBe('modelsRuntime');
    expect(result.current.runtimeEnvExpanded).toBe(true);

    act(() => {
      result.current.handleTabChange('other');
    });
    expect(result.current.currentTab).toBe('general');
    expect(result.current.focusedCard).toBe('interaction');

    act(() => {
      result.current.setRuntimeEnvExpanded(true);
      result.current.handleTabChange('modelsRuntime');
    });
    expect(result.current.currentTab).toBe('modelsRuntime');
    expect(result.current.runtimeEnvExpanded).toBe(false);

    act(() => {
      result.current.toggleRuntimeEnvExpanded();
    });
    expect(result.current.runtimeEnvExpanded).toBe(true);
  });
});
