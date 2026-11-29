#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENTRY_FILE = path.join(ROOT_DIR, 'content', 'index.js');
const OUT_FILE = path.join(ROOT_DIR, 'content', 'bundle.js');

const IMPORT_RE = /^\s*import\s+[\s\S]*?\s+from\s+['"](\.[^'"]+)['"]\s*;?\s*$/gm;

/**
 * Parse local relative imports from a module source string.
 * @param {string} source
 * @param {string} filePath
 * @returns {string[]}
 */
function parseLocalImports(source, filePath) {
    const dir = path.dirname(filePath);
    const deps = [];
    IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = IMPORT_RE.exec(source)) !== null) {
        const rel = match[1];
        const resolved = path.resolve(dir, rel.endsWith('.js') ? rel : `${rel}.js`);
        deps.push(resolved);
    }
    return deps;
}

/**
 * Collect modules in topological order from ENTRY_FILE, rejecting cycles.
 * @param {string} entryPath
 * @returns {Array<{ filePath: string, relPath: string, source: string }>}
 */
function collectDag(entryPath) {
    const visited = new Set();
    const visiting = new Set();
    const ordered = [];

    function visit(filePath, chain) {
        if (visited.has(filePath)) return;
        if (visiting.has(filePath)) {
            const cycle = [...chain, path.relative(ROOT_DIR, filePath)].join(' -> ');
            throw new Error(`Circular dependency detected: ${cycle}`);
        }
        visiting.add(filePath);
        const source = fs.readFileSync(filePath, 'utf8');
        const deps = parseLocalImports(source, filePath);
        for (const dep of deps) {
            visit(dep, [...chain, path.relative(ROOT_DIR, filePath)]);
        }
        visiting.delete(filePath);
        visited.add(filePath);
        ordered.push({
            filePath,
            relPath: path.relative(ROOT_DIR, filePath).replace(/\\/g, '/'),
            source,
        });
    }

    visit(entryPath, []);
    return ordered;
}

/**
 * Strip ES module import/export syntax for IIFE bundling.
 * @param {string} source
 * @returns {string}
 */
function stripModuleSyntax(source) {
    return source
        .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?\s*\n?/gm, '')
        .replace(/^\s*export\s+(?=(async\s+function|function|const|let|var)\b)/gm, '')
        .replace(/^\s*export\s*\{[^}]*\}\s*;?\s*\n?/gm, '')
        .trim();
}

/**
 * Build the IIFE bundle string and verify syntax via vm.Script.
 * @returns {string}
 */
function buildBundle() {
    const modules = collectDag(ENTRY_FILE);
    const sections = modules.map((mod) => {
        const body = stripModuleSyntax(mod.source);
        return `  // ${mod.relPath}\n${body
            .split('\n')
            .map((line) => (line.length ? `  ${line}` : ''))
            .join('\n')}`;
    });

    const output = `(() => {\n  "use strict";\n\n${sections.join('\n\n')}\n})();\n`;

    // Validate syntax and top-level IIFE declarations using Node's compiler
    new vm.Script(output, { filename: 'content/bundle.js' });
    return output;
}

function main() {
    const isCheck = process.argv.includes('--check');
    const output = buildBundle();

    if (isCheck) {
        if (!fs.existsSync(OUT_FILE)) {
            console.error('ERROR: content/bundle.js does not exist. Run `node scripts/build.js`.');
            process.exit(1);
        }
        const existing = fs.readFileSync(OUT_FILE, 'utf8');
        if (existing !== output) {
            console.error('ERROR: content/bundle.js is out of sync with content/*.js. Run `node scripts/build.js`.');
            process.exit(1);
        }
        console.log('OK: content/bundle.js is up to date and compiles cleanly.');
        return;
    }

    fs.writeFileSync(OUT_FILE, output, 'utf8');
    console.log(`Built ${path.relative(ROOT_DIR, OUT_FILE)} (${output.length} bytes).`);
}

if (require.main === module) {
    main();
}

module.exports = { buildBundle, collectDag, parseLocalImports, stripModuleSyntax };
