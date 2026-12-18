import { describe, expect, it } from 'vitest';
import { ParserContext, ParserSettings } from '../../src/core/parsers/types';
import { PythonParser } from '../../src/core/parsers/python';
import { GoParser } from '../../src/core/parsers/go';
import { RustParser } from '../../src/core/parsers/rust';
import { JavaParser } from '../../src/core/parsers/java';
import { CCppParser } from '../../src/core/parsers/cpp';
import { PhpParser } from '../../src/core/parsers/php';
import { RubyParser } from '../../src/core/parsers/ruby';
import { SwiftParser } from '../../src/core/parsers/swift';
import { HtmlParser } from '../../src/core/parsers/html';
import { CssParser } from '../../src/core/parsers/css';
import { VueParser } from '../../src/core/parsers/vue';
import { SvelteParser } from '../../src/core/parsers/svelte';

function makeContext(
  content: string,
  fileId: string,
  files: string[],
  settings: ParserSettings = { aliases: {} },
  javaPackageIndex = new Map<string, string>()
): ParserContext {
  return {
    fileId,
    content,
    settings,
    normalizedFileIds: Object.fromEntries(files.map((id) => [id, id])),
    javaPackageIndex,
  };
}

function targets(deps: { targetId: string }[]): string[] {
  return deps.map((dep) => dep.targetId);
}

describe('parser comment/string false-positive guards', () => {
  it('Python ignores commented and docstring imports', () => {
    const files = ['src/a.py', 'src/utils.py', 'pkg/__init__.py'];
    const content = `"""
import utils
"""
# import helpers
from .utils import thing
import pkg
`;
    const deps = new PythonParser().parse(makeContext(content, 'src/a.py', files));
    expect(targets(deps).sort()).toEqual(['pkg/__init__.py', 'src/utils.py']);
  });

  it('Python resolves packages through __init__.py', () => {
    const files = ['pkg/__init__.py', 'pkg/helpers.py', 'main.py'];
    const deps = new PythonParser().parse(makeContext('import pkg\n', 'main.py', files));
    expect(targets(deps)).toEqual(['pkg/__init__.py']);
  });

  it('Go ignores commented imports and resolves module block imports', () => {
    const files = ['cmd/main.go', 'pkg/helper/a.go'];
    const content = `package main

import (
  "fmt"
  "example.com/app/pkg/helper"
  // "example.com/app/missing"
)

// import "example.com/app/pkg/helper"
const text = "import \\"example.com/app/pkg/helper\\""
`;
    const deps = new GoParser().parse(
      makeContext(content, 'cmd/main.go', files, {
        aliases: {},
        goModule: 'example.com/app',
      })
    );
    expect(targets(deps)).toEqual(['pkg/helper/a.go']);
  });

  it('Rust ignores commented mod declarations', () => {
    const files = ['src/lib.rs', 'src/helper.rs'];
    const content = `// mod helper;\n/* mod helper; */\nmod helper;\n`;
    const deps = new RustParser().parse(makeContext(content, 'src/lib.rs', files));
    expect(targets(deps)).toEqual(['src/helper.rs']);
  });

  it('Java ignores commented imports', () => {
    const files = ['src/com/example/App.java', 'src/com/example/Foo.java'];
    const index = new Map([['com.example.Foo', 'src/com/example/Foo.java']]);
    const content = `// import com.example.Foo;\n/* import com.example.Foo; */\nimport com.example.Foo;\n`;
    const deps = new JavaParser().parse(
      makeContext(content, 'src/com/example/App.java', files, { aliases: {} }, index)
    );
    expect(targets(deps)).toEqual(['src/com/example/Foo.java']);
  });

  it('C/C++ ignores commented includes', () => {
    const files = ['src/a.cpp', 'src/b.h'];
    const content = `// #include "b.h"\n/* #include "b.h" */\n#include "b.h"\n`;
    const deps = new CCppParser().parse(makeContext(content, 'src/a.cpp', files));
    expect(targets(deps)).toEqual(['src/b.h']);
  });

  it('PHP ignores commented requires', () => {
    const files = ['src/a.php', 'src/b.php'];
    const content = `// require './b.php';\n# include './b.php';\n/* require_once './b.php'; */\nrequire './b.php';\n`;
    const deps = new PhpParser().parse(makeContext(content, 'src/a.php', files));
    expect(targets(deps)).toEqual(['src/b.php']);
  });

  it('Ruby ignores commented requires and =begin blocks', () => {
    const files = ['src/a.rb', 'src/b.rb'];
    const content = `# require_relative './b'\n=begin\nrequire_relative './b'\n=end\nrequire_relative './b'\n`;
    const deps = new RubyParser().parse(makeContext(content, 'src/a.rb', files));
    expect(targets(deps)).toEqual(['src/b.rb']);
  });

  it('Swift ignores commented imports', () => {
    const files = ['Sources/App.swift', 'Sources/Helper.swift'];
    const content = `// import Helper\n/* import Helper */\nimport Helper\n`;
    const deps = new SwiftParser().parse(makeContext(content, 'Sources/App.swift', files));
    expect(targets(deps)).toEqual(['Sources/Helper.swift']);
  });

  it('HTML ignores commented references', () => {
    const files = ['index.html', 'b.png'];
    const content = `<!-- <img src="b.png"> -->\n<img src="b.png">\n`;
    const deps = new HtmlParser().parse(makeContext(content, 'index.html', files));
    expect(targets(deps)).toEqual(['b.png']);
  });

  it('CSS ignores commented imports and urls', () => {
    const files = ['src/a.css', 'src/b.css'];
    const content = `/* @import "./b.css"; */\n@import "./b.css";\n`;
    const deps = new CssParser().parse(makeContext(content, 'src/a.css', files));
    expect(targets(deps)).toEqual(['src/b.css']);
  });

  it('Vue reads all script blocks and ignores commented template components', () => {
    const files = ['src/App.vue', 'src/a.ts', 'src/b.ts', 'src/Child.vue', 'src/Other.vue'];
    const content = `<script setup lang="ts">
import a from './a';
</script>
<!-- <Other /> -->
<template>
  <Child />
</template>
<script lang="ts">
import b from './b';
</script>
`;
    const deps = new VueParser().parse(makeContext(content, 'src/App.vue', files));
    expect(targets(deps).sort()).toEqual(['src/Child.vue', 'src/a.ts', 'src/b.ts']);
  });

  it('Svelte ignores commented component tags', () => {
    const files = ['src/App.svelte', 'src/Child.svelte', 'src/Other.svelte'];
    const content = `<!-- <Other /> -->\n<Child />\n<script>\nimport x from './x';\n</script>\n`;
    const deps = new SvelteParser().parse(makeContext(content, 'src/App.svelte', files));
    expect(targets(deps)).toEqual(['src/Child.svelte']);
  });
});
