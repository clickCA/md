import { useCallback } from "react";

import { useLocalSearchParams, useRouter } from "expo-router";

import { ImageViewer } from "../src/image/ImageViewer";

export default function ImageRoute() {
  const params = useLocalSearchParams<{ src: string; dir?: string; alt?: string }>();
  const router = useRouter();
  const src = typeof params.src === "string" ? params.src : "";
  const dir = typeof params.dir === "string" ? params.dir : "";
  const alt = typeof params.alt === "string" ? params.alt : "";

  const onClose = useCallback(() => router.back(), [router]);

  return <ImageViewer src={src} alt={alt} dir={dir} onClose={onClose} />;
}
