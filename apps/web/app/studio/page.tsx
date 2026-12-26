import type { Metadata } from "next";
import { Suspense } from "react";
import { loadProjects } from "@/lib/content";
import { Studio } from "./studio";
import "./studio.css";

// The editor has no login: keep it out of search results.
export const metadata: Metadata = { title: "Studio", robots: { index: false, follow: false } };

export default function StudioPage() {
  // Suspense: Studio reads ?project=, which a static export only knows in the browser
  return (
    <Suspense>
      <Studio projects={loadProjects()} />
    </Suspense>
  );
}
