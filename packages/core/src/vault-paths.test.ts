import { describe, expect, it } from 'vitest';
import {
  availableMoveTargets,
  ensureNoteExtension,
  hasPathCollision,
  isSameOrDescendant,
  joinVaultPath,
  nameOf,
  nextFolderPath,
  nextUntitledNotePath,
  parentOf,
  replacePathPrefix,
  validateEntryName,
} from './vault-paths';

describe('vault path helpers', () => {
  it('splits and joins vault-relative paths', () => {
    expect(parentOf('Projects/Alpha.md')).toBe('Projects');
    expect(parentOf('Welcome.md')).toBe('');
    expect(nameOf('Projects/Alpha.md')).toBe('Alpha.md');
    expect(joinVaultPath('Projects', 'Sub', 'Note.md')).toBe('Projects/Sub/Note.md');
    expect(joinVaultPath('', 'Note.md')).toBe('Note.md');
    expect(joinVaultPath('/Projects/', '/Alpha.md')).toBe('Projects/Alpha.md');
  });

  it('rewrites paths under a moved folder or note', () => {
    expect(replacePathPrefix('Projects/Alpha.md', 'Projects', 'Work/Projects')).toBe(
      'Work/Projects/Alpha.md'
    );
    expect(replacePathPrefix('Projects', 'Projects', 'Work')).toBe('Work');
    expect(replacePathPrefix('Welcome.md', 'Projects', 'Work')).toBe('Welcome.md');
    expect(isSameOrDescendant('Projects/Sub/A.md', 'Projects')).toBe(true);
    expect(isSameOrDescendant('Projects2/A.md', 'Projects')).toBe(false);
  });

  it('validates portable note and folder names', () => {
    expect(validateEntryName('Meeting notes')).toBeNull();
    expect(validateEntryName('2026-12-30')).toBeNull();
    expect(validateEntryName('')).toMatch(/Enter a name/);
    expect(validateEntryName('   ')).toMatch(/Enter a name/);
    expect(validateEntryName('.hidden')).toMatch(/cannot start with a dot/);
    expect(validateEntryName('..')).toMatch(/not allowed/);
    expect(validateEntryName('a/b')).toMatch(/cannot contain/);
    expect(validateEntryName('a\\b')).toMatch(/cannot contain/);
    expect(validateEntryName('bad:name')).toMatch(/cannot contain/);
    expect(validateEntryName('trailing ')).toBeNull(); // trimmed before checks
    expect(validateEntryName('trailing.')).toMatch(/cannot end with a dot/);
    expect(validateEntryName('x'.repeat(121))).toMatch(/too long/);
  });

  it('rejects Windows reserved device names, with or without an extension', () => {
    for (const name of ['CON', 'con', 'NUL.md', 'aux', 'COM1', 'lpt9.md', 'Prn.txt']) {
      expect(validateEntryName(name)).toMatch(/reserved by Windows/);
    }
    for (const name of ['console', 'COM0', 'null', 'notes.aux']) {
      expect(validateEntryName(name)).toBeNull();
    }
  });

  it('adds .md to note names unless already present', () => {
    expect(ensureNoteExtension('Ideas')).toBe('Ideas.md');
    expect(ensureNoteExtension('Ideas.MD')).toBe('Ideas.MD');
    expect(ensureNoteExtension('a.b')).toBe('a.b.md');
  });

  it('detects collisions case-insensitively, ignoring a moved subtree', () => {
    expect(hasPathCollision('Projects/Alpha.md', ['projects/alpha.md'])).toBe(true);
    expect(hasPathCollision('Projects', ['Projects/Alpha.md'])).toBe(false);
    expect(
      hasPathCollision('Projects/Sub', ['Projects/Sub/Alpha.md'], 'Projects/Sub')
    ).toBe(false);
    expect(
      hasPathCollision('Work/Projects', ['Projects/Alpha.md', 'Work/Projects'], 'Projects')
    ).toBe(true);
    expect(hasPathCollision('Work', ['Work/Other.md'])).toBe(false);
  });

  it('generates unique untitled notes and folders', () => {
    expect(nextUntitledNotePath('', ['Untitled.md', 'Untitled 2.md'])).toBe('Untitled 3.md');
    expect(nextUntitledNotePath('Projects', ['Projects/Untitled.md'])).toBe(
      'Projects/Untitled 2.md'
    );
    expect(nextFolderPath('', ['New folder'])).toBe('New folder 2');
    expect(nextFolderPath('Projects', ['Projects/New folder'])).toBe('Projects/New folder 2');
  });

  it('lists valid move targets without the folder itself or name collisions', () => {
    const folders = ['Projects', 'Projects/Sub', 'Archive', 'Work'];
    const existing = ['Projects', 'Projects/Sub', 'Projects/Sub/A.md', 'Archive', 'Work/Other.md'];
    expect(availableMoveTargets('Projects', folders, existing)).toEqual(['Archive', 'Work']);
    // Work/Projects already exists, so the folder cannot move into Work.
    expect(
      availableMoveTargets('Projects', folders, [...existing, 'Work/Projects'])
    ).toEqual(['Archive']);
    // A note called Sub.md can move anywhere; no folder holds that file name.
    expect(availableMoveTargets('Projects/Sub.md', folders, existing)).toEqual([
      'Archive',
      'Projects',
      'Projects/Sub',
      'Work',
    ]);
    // Hidden folders are never offered as destinations.
    expect(
      availableMoveTargets('Note.md', [...folders, '.trash', '.obsidian', 'Work/.hidden'], existing)
    ).toEqual(['Archive', 'Projects', 'Projects/Sub', 'Work']);
  });
});
