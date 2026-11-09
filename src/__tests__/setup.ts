// Never let a developer's real credentials or mode leak into the suite.
for (const key of ['OPENAI_ADMIN_KEY', 'OPENAI_ADMIN_ADMIN_KEY', 'AUTH_MODE', 'OPENAI_ADMIN_TOOL_TIERS', 'CONDUIT_S2S_SECRET']) delete process.env[key];
