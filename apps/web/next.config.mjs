/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export", // GitHub Pages: static files only
  trailingSlash: true,
  images: { unoptimized: true },
  basePath: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
  transpilePackages: ["@rais/viewer"]
};

export default nextConfig;
