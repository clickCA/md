import { describe, expect, it } from 'vitest';
import {
  addTagToContent,
  collectTags,
  extractTags,
  normalizeTag,
  removeTagFromContent,
} from './tags';

describe('normalizeTag', () => {
  it('normalizes case, hashes and trailing slashes', () => {
    expect(normalizeTag(' #Project/Alpha/ ')).toBe('project/alpha');
    expect(normalizeTag('ideas')).toBe('ideas');
    expect(normalizeTag('的思路')).toBe('的思路');
  });

  it('rejects empty, numeric-only and punctuated tags', () => {
    expect(normalizeTag('')).toBeNull();
    expect(normalizeTag('#')).toBeNull();
    expect(normalizeTag('2026')).toBeNull();
    expect(normalizeTag('two words')).toBeNull();
    expect(normalizeTag('a#b')).toBeNull();
    expect(normalizeTag('x'.repeat(65))).toBeNull();
  });
});

describe('extractTags', () => {
  it('finds inline and nested tags, deduplicated and normalized', () => {
    expect(
      extractTags('Plan for #Project/Alpha and #ideas.\nAlso #Ideas and (#work) plus #ideas!')
    ).toEqual(['project/alpha', 'ideas', 'work']);
  });

  it('ignores headings, code fences, inline code, numbers and URL fragments', () => {
    const content = [
      '# Heading One',
      '## Not a tag',
      '',
      'Inline `#ignored` and a fence:',
      '```sh',
      'echo #also-ignored',
      '```',
      '',
      'Issue #123 and https://example.com/page#section',
      'Not tags: C#code, word#tag',
    ].join('\n');
    expect(extractTags(content)).toEqual([]);
  });

  it('reads inline and block YAML frontmatter tags alongside inline tags', () => {
    expect(
      extractTags('---\ntitle: Notes\ntags: [work, Ideas]\n---\nBody #later')
    ).toEqual(['work', 'ideas', 'later']);

    expect(extractTags('---\ntags:\n  - work\n  - "project/x"\n---\nBody')).toEqual([
      'work',
      'project/x',
    ]);
  });

  it('does not treat a horizontal rule as frontmatter', () => {
    expect(extractTags('---\n\nSome #tag\n\n---')).toEqual(['tag']);
  });
});

describe('collectTags', () => {
  it('counts notes per tag and sorts by count then name', () => {
    const tags = collectTags([
      { path: 'A.md', content: '#ideas #work' },
      { path: 'B.md', content: 'More #ideas' },
      { path: 'C.md', content: '---\ntags: [alpha]\n---\n#work' },
    ]);
    expect(tags).toEqual([
      { tag: 'ideas', count: 2, paths: ['A.md', 'B.md'] },
      { tag: 'work', count: 2, paths: ['A.md', 'C.md'] },
      { tag: 'alpha', count: 1, paths: ['C.md'] },
    ]);
  });
});

describe('addTagToContent', () => {
  it('appends a tag on its own line', () => {
    expect(addTagToContent('# Note\nBody', 'ideas')).toBe('# Note\nBody\n\n#ideas\n');
    expect(addTagToContent('# Note\n', 'ideas')).toBe('# Note\n\n#ideas\n');
    expect(addTagToContent('', 'ideas')).toBe('#ideas\n');
  });

  it('does nothing for duplicates or invalid tags', () => {
    expect(addTagToContent('Body #ideas\n', '#IDEAS')).toBe('Body #ideas\n');
    expect(addTagToContent('---\ntags: [ideas]\n---\nBody\n', 'ideas')).toBe(
      '---\ntags: [ideas]\n---\nBody\n'
    );
    expect(addTagToContent('Body', 'two words')).toBe('Body');
  });
});

describe('removeTagFromContent', () => {
  it('removes a standalone inline tag and tidies blank lines', () => {
    expect(removeTagFromContent('Hello\n\n#todo\n', 'todo')).toBe('Hello\n');
    expect(removeTagFromContent('Hello #todo world\n', '#todo')).toBe('Hello world\n');
  });

  it('leaves longer tags with the same prefix untouched', () => {
    expect(removeTagFromContent('One #project Two #project/alpha\n', 'project')).toBe(
      'One Two #project/alpha\n'
    );
  });

  it('rewrites frontmatter tag arrays and block lists', () => {
    expect(
      removeTagFromContent('---\ntitle: X\ntags: [work, ideas]\n---\n# Note\nBody #ideas\n', 'ideas')
    ).toBe('---\ntitle: X\ntags: [work]\n---\n# Note\nBody\n');

    expect(
      removeTagFromContent('---\ntags:\n  - work\n  - ideas\n---\nBody\n', 'work')
    ).toBe('---\ntags:\n  - ideas\n---\nBody\n');

    expect(removeTagFromContent('---\ntags: [work]\n---\nBody\n', 'work')).toBe(
      '---\n---\nBody\n'
    );
  });

  it('is a no-op when the tag is absent or invalid', () => {
    const content = 'Body with #ideas\n';
    expect(removeTagFromContent(content, 'missing')).toBe(content);
    expect(removeTagFromContent(content, 'bad tag')).toBe(content);
  });

  it('removes every duplicate occurrence and keeps surrounding spacing natural', () => {
    expect(removeTagFromContent('#todo #todo\nBody\n', 'todo')).toBe('Body\n');
    expect(removeTagFromContent('Hello #todo #todo world\n', 'todo')).toBe('Hello world\n');
    expect(removeTagFromContent('Hello #todo, world\n', 'todo')).toBe('Hello, world\n');
    expect(removeTagFromContent('#todo first\n', 'todo')).toBe('first\n');
    expect(removeTagFromContent('Line\n\n#todo\n\nNext\n', 'todo')).toBe('Line\n\nNext\n');
    expect(removeTagFromContent('#todo\n\nNext\n', 'todo')).toBe('Next\n');
    expect(removeTagFromContent('Line\n#todo\n\nNext\n', 'todo')).toBe('Line\n\nNext\n');
  });

  it('preserves unrelated whitespace, hard breaks and blank lines', () => {
    const content = 'Line one  \nLine two\n\n\n\nPara #todo and `#todo` and #todo/alpha\n';
    expect(removeTagFromContent(content, 'todo')).toBe(
      'Line one  \nLine two\n\n\n\nPara and `#todo` and #todo/alpha\n'
    );
  });

  it('ignores tags inside code fences and inline code, like extraction does', () => {
    const content = [
      'Real #todo',
      'Inline `#todo` stays',
      '```md',
      '#todo stays in the fence',
      '```',
      'Also #Todo upper-case is removed',
      '',
    ].join('\n');
    const next = removeTagFromContent(content, 'todo');
    expect(next).toBe(
      [
        'Real',
        'Inline `#todo` stays',
        '```md',
        '#todo stays in the fence',
        '```',
        'Also upper-case is removed',
        '',
      ].join('\n')
    );
    expect(extractTags(next)).toEqual([]);
  });

  it('preserves CRLF line endings when removing a standalone tag', () => {
    expect(removeTagFromContent('Line\r\n\r\n#todo\r\n', 'todo')).toBe('Line\r\n');
    expect(removeTagFromContent('A #todo B\r\n', 'todo')).toBe('A B\r\n');
  });
});
