import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_TOOL_DEFS } from '../tools/index.js';

/**
 * Packaging, identity, and CI contract shared with the rest of the fleet
 * (jamf-mcp, anthropic-admin-mcp). These files are not exercised by the
 * unit tests, so drift is caught here.
 */
const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const sha256 = (path: string) => createHash('sha256').update(readFileSync(new URL(path, root))).digest('hex');
const toolNames = new Set(ALL_TOOL_DEFS.map((d) => d.tool.name));

describe('fleet-shared files are byte-identical to jamf-mcp', () => {
  it('src/s2s-verify.ts', () => {
    expect(sha256('src/s2s-verify.ts')).toBe('13d2d836024cd1ce40c01217355cac781b6e59c5404ebad3fed8265ab570739d');
  });

  it('scripts/lint-destructive-warnings.mjs', () => {
    expect(sha256('scripts/lint-destructive-warnings.mjs')).toBe('efe85716cbb9af438236b93cb1a5d446e93483b4e28636070a9c9de642f36ede');
  });
});

describe('repository identity is WYRE-AI', () => {
  it('server.json', () => {
    const server = JSON.parse(read('server.json'));
    expect(server.name).toBe('io.github.WYRE-AI/openai-admin-mcp');
    expect(server.repository).toEqual({ url: 'https://github.com/WYRE-AI/openai-admin-mcp', source: 'github' });
    expect(server.packages[0].identifier).toMatch(/^ghcr\.io\/wyre-ai\/openai-admin-mcp:/);
    const key = server.packages[0].environmentVariables.find((v: { name: string }) => v.name === 'OPENAI_ADMIN_KEY');
    expect(key).toMatchObject({ isRequired: true, isSecret: true });
  });

  it('package.json', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.name).toBe('@wyre-ai/openai-admin-mcp');
    expect(pkg.repository.url).toBe('https://github.com/WYRE-AI/openai-admin-mcp');
  });

  it.each(['package.json', 'server.json', 'Dockerfile', 'README.md', 'docker-compose.yml', '.github/workflows/release.yml'])('%s does not point at a personal account', (path) => {
    expect(read(path)).not.toMatch(/asachs01/);
  });
});

describe('credential env name', () => {
  it.each(['.env.example', 'README.md', 'server.json', 'src/config.ts', 'src/client.ts', 'docker-compose.yml'])('%s never uses the doubled OPENAI_ADMIN_ADMIN_KEY', (path) => {
    expect(read(path)).not.toContain('OPENAI_ADMIN_ADMIN_KEY');
  });

  it('.env.example documents OPENAI_ADMIN_KEY and the fleet CONDUIT_S2S_SECRET, both empty', () => {
    const env = read('.env.example');
    expect(env).toMatch(/^OPENAI_ADMIN_KEY=$/m);
    expect(env).toMatch(/^CONDUIT_S2S_SECRET=$/m);
  });
});

describe('Dockerfile', () => {
  const dockerfile = read('Dockerfile');

  it('bakes no secret into ARG or ENV', () => {
    const lines = dockerfile.split('\n').filter((l) => /^\s*(ARG|ENV)\b/.test(l) || /^\s+[A-Z_]+=/.test(l));
    for (const line of lines) expect(line).not.toMatch(/SECRET|_KEY\b|TOKEN|PASSWORD/i);
  });

  it('runs the HTTP transport in gateway mode with read tier, like jamf-mcp', () => {
    for (const env of ['MCP_TRANSPORT=http', 'MCP_HTTP_PORT=8080', 'MCP_HTTP_HOST=0.0.0.0', 'AUTH_MODE=gateway', 'OPENAI_ADMIN_TOOL_TIERS=read']) {
      expect(dockerfile).toContain(env);
    }
    expect(dockerfile).toContain('LABEL io.modelcontextprotocol.server.name="io.github.WYRE-AI/openai-admin-mcp"');
    expect(dockerfile).toMatch(/^USER /m);
  });
});

describe('workflows', () => {
  it('release.yml pins the reviewed reusable workflow with actions: read and HIGH,CRITICAL', () => {
    const release = read('.github/workflows/release.yml');
    expect(release).toContain('uses: WYRE-AI/reusable-workflows/.github/workflows/mcp-server-release.yml@4c8ca0362e784d01f7ad262ecd09132f8484f0e1');
    expect(release).toMatch(/^\s+actions: read\b/m);
    expect(release).toContain('fail-on-severity: HIGH,CRITICAL');
    expect(release).toContain('image-name: ghcr.io/wyre-ai/openai-admin-mcp');
  });

  it.each(['ci.yml', 'gitleaks.yml'])('%s installs without lifecycle scripts and never persists checkout credentials', (file) => {
    const wf = read(`.github/workflows/${file}`);
    for (const m of wf.matchAll(/run:\s*npm ci[^\n]*/g)) expect(m[0]).toContain('--ignore-scripts');
    const checkouts = wf.match(/uses: actions\/checkout@/g) ?? [];
    const persist = wf.match(/persist-credentials: false/g) ?? [];
    expect(persist.length).toBe(checkouts.length);
  });

  it('mcp-assert canary and every evals/ suite name a real tool, with no network needed', () => {
    const assertWf = read('.github/workflows/mcp-assert.yml');
    const canary = /canary-tool:\s*(\S+)/.exec(assertWf)?.[1];
    expect(toolNames.has(canary ?? '')).toBe(true);
    expect(assertWf).toMatch(/extra-suite:\s*evals/);

    const evals = readdirSync(new URL('evals/', root)).filter((f) => f.endsWith('.yaml'));
    expect(evals.length).toBeGreaterThan(0);
    for (const file of evals) {
      const text = read(`evals/${file}`);
      expect(text, file).toMatch(/^assert:/m);
      expect(text, file).toMatch(/is_error: true/);
      const tool = /^\s+tool:\s*(\S+)/m.exec(text)?.[1];
      expect(toolNames.has(tool ?? ''), `${file}: ${tool}`).toBe(true);
    }
  });
});

describe('fixed upstream host', () => {
  it.each(['src/egress.ts', 'src/base-url.ts', 'src/ip-policy.ts'])('%s does not exist', (path) => {
    expect(existsSync(new URL(path, root))).toBe(false);
  });
});

describe('CHANGELOG', () => {
  it('follows Keep a Changelog 1.1.0', () => {
    const changelog = read('CHANGELOG.md');
    expect(changelog).toContain('https://keepachangelog.com/en/1.1.0/');
    expect(changelog).toMatch(/^## \[Unreleased\]$/m);
  });
});
