import { VillaAzulRender, CapillaRender, TresVolRender } from "./renders";
export const RENDER_BY_SLUG: Record<string, React.ReactNode> = {
  "villa-azul": VillaAzulRender,
  "capilla-del-alba": CapillaRender,
  "tres-volumenes": TresVolRender,
};
