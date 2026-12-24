import { useEffect, useRef } from 'react';
import type { PrimarySettingsTab } from '../SettingsSidebar';
import type { LibraryTab } from '../LibrarySection';

interface LazyTabLoaders {
  loadAgents: () => void;
}

export interface LazyTabRouteOptions {
  libraryTab?: LibraryTab;
  runtimeEnvExpanded?: boolean;
}

// Load heavy list / AI-feature data only when the corresponding panel is first opened.
// Opening Settings previously stampeded providers + agents + CLI probes at once.
// Commit / prompt-enhancer config probes multiple CLIs and must stay off first paint.
export function useLazyTabData(
  currentTab: PrimarySettingsTab,
  { loadAgents }: LazyTabLoaders,
  { libraryTab = 'agents', runtimeEnvExpanded = false }: LazyTabRouteOptions = {}
) {
  const loadedRef = useRef(new Set<string>());
  useEffect(() => {
    const loadOnce = (key: string, run: () => void) => {
      if (loadedRef.current.has(key)) return;
      loadedRef.current.add(key);
      run();
    };

    if (currentTab === 'modelsRuntime' && runtimeEnvExpanded) {
      loadOnce('models-runtime-env', () => {
        window.sendToJava?.('get_dependency_status:');
      });
    }

    if (currentTab === 'aiFeatures') {
      loadOnce('commit-ai', () => {
        window.sendToJava?.('get_commit_prompt:');
        window.sendToJava?.('get_commit_ai_config:');
      });
      loadOnce('prompt-enhancer', () => {
        window.sendToJava?.('get_prompt_enhancer_config:');
      });
    }

    if (currentTab === 'library') {
      if (libraryTab === 'agents') {
        loadOnce('agents', () => {
          loadAgents();
        });
      } else if (libraryTab === 'skills') {
        loadOnce('skills', () => {
          window.sendToJava?.('get_all_skills:{}');
        });
      } else if (libraryTab === 'prompts') {
        loadOnce('prompts', () => {
          window.sendToJava?.('get_project_info:{}');
          window.sendToJava?.(`get_prompts:${JSON.stringify({ scope: 'global', provider: 'qwen' })}`);
          window.sendToJava?.(`get_prompts:${JSON.stringify({ scope: 'project', provider: 'qwen' })}`);
        });
      }
    }
  }, [currentTab, libraryTab, runtimeEnvExpanded, loadAgents]);
}
