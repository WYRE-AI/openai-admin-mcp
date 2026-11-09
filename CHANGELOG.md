# Changelog

## 0.1.0

- Initial OpenAI Admin MCP server release.
- Exposes 30 read-only OpenAI Admin API tools.
- Supports stdio and gateway HTTP transports.
- Uses a single OpenAI Admin API key and redacts credentials from errors and logs.
- Refuses redirects and maps upstream errors with request IDs.
