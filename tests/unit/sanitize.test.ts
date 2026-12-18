import { describe, expect, it } from 'vitest';
import {
  C_STYLE_COMMENTS,
  HTML_COMMENTS,
  PYTHON_COMMENTS,
  RUBY_COMMENTS,
  stripComments,
} from '../../src/core/parsers/sanitize';

describe('stripComments', () => {
  it('blanks line comments while preserving length and newlines', () => {
    const input = 'import a // import b\nconst x = 1;\n';
    const output = stripComments(input, C_STYLE_COMMENTS);
    expect(output).toHaveLength(input.length);
    expect(output.split('\n')).toHaveLength(input.split('\n').length);
    expect(output).toContain('import a ');
    expect(output).not.toContain('import b');
  });

  it('blanks block comments across lines', () => {
    const input = '/* import a\nimport b */\nimport c';
    const output = stripComments(input, C_STYLE_COMMENTS);
    expect(output).not.toContain('import a');
    expect(output).not.toContain('import b');
    expect(output).toContain('import c');
  });

  it('does not strip comment markers inside string literals', () => {
    const input = `const url = "https://example.com/a"; // real comment`;
    const output = stripComments(input, C_STYLE_COMMENTS);
    expect(output).toContain('https://example.com/a');
    expect(output).not.toContain('real comment');
  });

  it('blanks Python docstrings and comments but keeps imports', () => {
    const input = `"""\nimport fake\n"""\n# import fake2\nimport real`;
    const output = stripComments(input, PYTHON_COMMENTS);
    expect(output).not.toContain('fake');
    expect(output).toContain('import real');
  });

  it('blanks Ruby =begin/=end blocks', () => {
    const input = '=begin\nrequire "a"\n=end\nrequire "b"';
    const output = stripComments(input, RUBY_COMMENTS);
    expect(output).not.toContain('require "a"');
    expect(output).toContain('require "b"');
  });

  it('blanks HTML comments', () => {
    const input = '<!-- <img src="a.png"> --><img src="b.png">';
    const output = stripComments(input, HTML_COMMENTS);
    expect(output).not.toContain('a.png');
    expect(output).toContain('b.png');
  });

  it('keeps PHP 8 attributes while blanking `#` comments', () => {
    const input = '#[Route("/api")]\n# import fake\nuse Real\\Thing;';
    const output = stripComments(input, { line: ['#'] });
    expect(output).toContain('#[Route("/api")]');
    expect(output).not.toContain('import fake');
    expect(output).toContain('use Real\\Thing;');
  });
});
