# Duplex SDKs

Official public SDK source and integration examples for [Duplex](https://duplex.ng).

## Install

| Package | Purpose |
| --- | --- |
| `@duplex-sdk/client` | Browser calls |
| `@duplex-sdk/server` | Backend API |
| `@duplex-sdk/react` | React components and hooks |
| `@duplex-sdk/react-native` | React Native calls |
| `@duplex-sdk/telcom-adapter` | Native call integration |
| `@duplex-sdk/expo-callkit-telecom` | CallKit and Telecom module used by the adapter |
| `@duplex-sdk/mcp` | MCP server for AI assistants |

## Build with AI

In Claude Code: `/plugin marketplace add majortyga/duplex-sdk`, then `/plugin install duplex@duplex`. Any other MCP client: `npx -y @duplex-sdk/mcp`.

Install the SDK for your platform with npm or pnpm. See [SDK documentation](docs/sdk/README.md), [examples](examples/) and [API reference](https://api.duplex.ng/docs).

## Build from source

Use Node.js 22.11+ and pnpm 10.26.2. Run `pnpm install` and `pnpm build`.

This repository is synchronized from the Duplex development workspace. Private backend code, infrastructure and private Git history are not included.
