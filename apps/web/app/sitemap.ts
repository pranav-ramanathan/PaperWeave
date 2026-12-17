import type { MetadataRoute } from 'next';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/privacy', '/terms', '/help'].map((path) => ({
    url: `https://paperweave.tech${path}`,
  }));
}
