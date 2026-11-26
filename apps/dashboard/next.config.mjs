/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  distDir: process.env.BOT_DASHBOARD_DIST_DIR || '.next',
  transpilePackages: ['@discord-ai/shared'],
};

export default nextConfig;
