import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "neksora",
    short_name: "neksora",
    description: "Manage analytics projects and collection keys",
    start_url: "/app",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#4f46e5",
    icons: [192, 512].map((size) => ({
      src: `/brand/app-icon-${size}.png`,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose: "any",
    })),
  };
}
