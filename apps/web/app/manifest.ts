import type { MetadataRoute } from "next";

// Adding the site to a phone's home screen opens the chat, in our colours.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "startHunt",
    short_name: "startHunt",
    start_url: "/chat",
    display: "standalone",
    background_color: "#07070a",
    theme_color: "#07070a",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      // A phone may cut this one to a circle, so the seal sits well inside it.
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
