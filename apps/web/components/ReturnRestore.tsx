import { restoreReturn, topAfterReturn, valid } from "@/lib/return-point";

// Goes in <head>: the script must exist before the first frame.
export function ReturnRestore() {
  return <script dangerouslySetInnerHTML={{ __html: `(${restoreReturn})(${valid},window);(${topAfterReturn})(${valid},window)` }} />;
}
