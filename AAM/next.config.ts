import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PDF parsing for the inventory PO pipeline must run from node_modules, not the bundle.
  serverExternalPackages: ['pdf-parse', 'pdfjs-dist'],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.supabase.co",
      },
    ],
  },
  // Vercel automatically handles serverless functions and edge middleware.
  // All pages using 'force-dynamic' will be server-rendered on each request.
};

export default nextConfig;
