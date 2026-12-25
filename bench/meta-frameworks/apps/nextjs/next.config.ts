import type { NextConfig } from 'next';

// This folder is the whole app: without this, Next takes the repository around it, by its lockfile.
const config: NextConfig = {
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
};

export default config;
