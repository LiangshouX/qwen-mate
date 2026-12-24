import { describe, it, expect } from 'vitest';
import {
  normalizeToolName,
  isToolName,
  FILE_MODIFY_TOOL_NAMES,
  EDIT_TOOL_NAMES,
  READ_TOOL_NAMES,
  BASH_TOOL_NAMES,
  SEARCH_TOOL_NAMES,
} from './toolConstants';

describe('normalizeToolName', () => {
  it('lowercases standard names', () => {
    expect(normalizeToolName('Edit')).toBe('edit');
    expect(normalizeToolName('Write')).toBe('write');
  });

  it('maps "Search Replace" (alternate UI name) to search_replace', () => {
    expect(normalizeToolName('Search Replace')).toBe('search_replace');
    expect(normalizeToolName('search-replace')).toBe('search_replace');
  });

  it('keeps camelCase tools as concatenated lower (TaskCreate)', () => {
    expect(normalizeToolName('TaskCreate')).toBe('taskcreate');
  });

  it('strips mcp prefix', () => {
    expect(normalizeToolName('mcp__server__Edit')).toBe('edit');
  });
});

describe('FILE_MODIFY_TOOL_NAMES', () => {
  it('recognizes Search Replace aliases as file-modify tools', () => {
    expect(isToolName('Search Replace', FILE_MODIFY_TOOL_NAMES)).toBe(true);
    expect(isToolName('search_replace', FILE_MODIFY_TOOL_NAMES)).toBe(true);
    expect(isToolName('SearchReplace', FILE_MODIFY_TOOL_NAMES)).toBe(true);
    expect(isToolName('str_replace', FILE_MODIFY_TOOL_NAMES)).toBe(true);
  });

  it('still recognizes classic Edit/Write', () => {
    expect(isToolName('Edit', FILE_MODIFY_TOOL_NAMES)).toBe(true);
    expect(isToolName('Write', FILE_MODIFY_TOOL_NAMES)).toBe(true);
  });
});

describe('EDIT_TOOL_NAMES', () => {
  it('routes Search Replace to edit tool UI grouping', () => {
    expect(isToolName('Search Replace', EDIT_TOOL_NAMES)).toBe(true);
  });

  it('recognizes Qwen write_file as an edit tool', () => {
    expect(isToolName('write_file', EDIT_TOOL_NAMES)).toBe(true);
  });
});

describe('Qwen Code CLI tool names', () => {
  it('registers run_shell_command as a bash tool', () => {
    expect(isToolName('run_shell_command', BASH_TOOL_NAMES)).toBe(true);
  });

  it('registers read_many_files as a read tool', () => {
    expect(isToolName('read_many_files', READ_TOOL_NAMES)).toBe(true);
  });

  it('registers grep_search and list_directory as search tools', () => {
    expect(isToolName('grep_search', SEARCH_TOOL_NAMES)).toBe(true);
    expect(isToolName('list_directory', SEARCH_TOOL_NAMES)).toBe(true);
  });
});
