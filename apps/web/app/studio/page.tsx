import type { Metadata } from "next";
import { Suspense } from "react";
import { loadProjects } from "@/lib/content";
import { Studio } from "./studio";
import "./studio.css";

export const metadata: Metadata = { title: "Studio" };

export default function StudioPage() {
  // Suspense: Studio reads ?project=, which a static export only knows in the browser
  return (
    <Suspense>
      <Studio projects={loadProjects()} />
    </Suspense>
  );
}
