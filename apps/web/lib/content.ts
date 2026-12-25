import fs from "node:fs";
import path from "node:path";
import { validateProject, type Project } from "./project";

const DIR = path.join(process.cwd(), "content/projects");

// Build time only (fs). A bad file fails the build with its name in the message.
export function loadProjects(): Project[] {
  return fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        const p = validateProject(JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")));
        if (`${p.slug}.json` !== f) throw new Error(`slug "${p.slug}" must match the file name`);
        return p;
      } catch (err) {
        throw new Error(`content/projects/${f}: ${(err as Error).message}`);
      }
    })
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));
}
